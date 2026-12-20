package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	stdhtml "html"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

var allowedExt = map[string]string{
	".pdf":      "pdf",
	".png":      "image",
	".jpg":      "image",
	".jpeg":     "image",
	".gif":      "image",
	".webp":     "image",
	".svg":      "image",
	".md":       "md",
	".markdown": "md",
	".txt":      "md",
}

var (
	previewMu    sync.RWMutex
	previewCache = make(map[string]linkMeta)
	safeNameRe   = regexp.MustCompile(`[^a-zA-Z0-9._-]`)
	ogImgRe1     = regexp.MustCompile(`(?i)<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']`)
	ogImgRe2     = regexp.MustCompile(`(?i)<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']`)
	ogTitleRe1   = regexp.MustCompile(`(?i)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']`)
	ogTitleRe2   = regexp.MustCompile(`(?i)<title[^>]*>([^<]+)</title>`)
	iconRe1            = regexp.MustCompile(`(?i)<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']`)
	iconRe2            = regexp.MustCompile(`(?i)<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*icon[^"']*["']`)
	ytPlaylistCountRe1 = regexp.MustCompile(`"numVideosText":\{"runs":\[\{"text":"([0-9,]+)"`)
	ytPlaylistCountRe2 = regexp.MustCompile(`"videoCount":"([0-9,]+)"`)
	ytPlaylistCountRe3 = regexp.MustCompile(`"stats":\[\{"runs":\[\{"text":"([0-9,]+)"`)
	ytPlaylistCountRe4 = regexp.MustCompile(`"([0-9,]+)\s+videos"`)
)

type linkMeta struct {
	ThumbnailURL string `json:"thumbnail_url"`
	FaviconURL   string `json:"favicon_url"`
	Title        string `json:"title"`
	VideoCount   int    `json:"video_count,omitempty"`
}

func parsePlaylistVideoCount(html string) int {
	for _, re := range []*regexp.Regexp{ytPlaylistCountRe1, ytPlaylistCountRe2, ytPlaylistCountRe3, ytPlaylistCountRe4} {
		if m := re.FindStringSubmatch(html); len(m) > 1 {
			numStr := strings.ReplaceAll(m[1], ",", "")
			if n, err := strconv.Atoi(numStr); err == nil && n > 0 {
				return n
			}
		}
	}
	return 0
}

func UploadRoot() string {
	u := os.Getenv("UPLOAD_DIR")
	if u == "" {
		u = "./uploads"
	}
	abs, err := filepath.Abs(u)
	if err != nil {
		return u
	}
	_ = os.MkdirAll(abs, 0755)
	return abs
}

func RegisterFileRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/folders", auth.RequireUser(handleListFolders))
	mux.HandleFunc("POST /api/v1/folders", auth.RequireUser(handleCreateFolder))
	mux.HandleFunc("PATCH /api/v1/folders/{folderId}", auth.RequireUser(handlePatchFolder))
	mux.HandleFunc("DELETE /api/v1/folders/{folderId}", auth.RequireUser(handleDeleteFolder))

	mux.HandleFunc("GET /api/v1/items/link-preview", auth.RequireUser(handleLinkPreview))
	mux.HandleFunc("GET /api/v1/items", auth.RequireUser(handleListItems))
	mux.HandleFunc("POST /api/v1/items", auth.RequireUser(handleCreateItem))
	mux.HandleFunc("POST /api/v1/items/upload", auth.RequireUser(handleUploadItem))
	mux.HandleFunc("PATCH /api/v1/items/{itemId}", auth.RequireUser(handlePatchItem))
	mux.HandleFunc("DELETE /api/v1/items/{itemId}", auth.RequireUser(handleDeleteItem))
	mux.HandleFunc("GET /api/v1/items/{itemId}/download", auth.RequireUser(handleDownloadItem))
}

func folderOut(f bson.M) map[string]any {
	oid, _ := f["_id"].(bson.ObjectID)
	var pid any = nil
	if s, ok := f["parent_id"].(string); ok && s != "" {
		pid = s
	}
	return map[string]any{
		"id":         oid.Hex(),
		"parent_id":  pid,
		"name":       docStr(f, "name"),
		"created_at": docTime(f, "created_at"),
	}
}

func itemOut(i bson.M) map[string]any {
	oid, _ := i["_id"].(bson.ObjectID)
	var fid any = nil
	if s, ok := i["folder_id"].(string); ok && s != "" {
		fid = s
	}
	var fp any = nil
	if s, ok := i["file_path"].(string); ok && s != "" {
		fp = s
	}
	return map[string]any{
		"id":            oid.Hex(),
		"folder_id":     fid,
		"type":          firstNonEmpty(docStr(i, "type"), "note"),
		"title":         docStr(i, "title"),
		"content":       docStr(i, "content"),
		"url":           docStr(i, "url"),
		"tags":          asStringSlice(i["tags"]),
		"thumbnail_url": docStr(i, "thumbnail_url"),
		"favicon_url":   docStr(i, "favicon_url"),
		"file_path":     fp,
		"updated_at":    docTime(i, "updated_at"),
	}
}

func isPrivateHost(host string) bool {
	h := strings.ToLower(host)
	if h == "" || h == "localhost" || h == "::1" || h == "[::1]" || strings.HasSuffix(h, ".local") {
		return true
	}
	for _, p := range []string{"127.", "10.", "192.168.", "169.254.", "0."} {
		if strings.HasPrefix(h, p) {
			return true
		}
	}
	return false
}

func extractYouTubeVideoID(u *url.URL) string {
	host := strings.ToLower(u.Hostname())
	if host == "youtu.be" {
		parts := strings.Split(strings.TrimLeft(u.Path, "/"), "/")
		if len(parts) > 0 {
			return parts[0]
		}
		return ""
	}
	if strings.Contains(host, "youtube.com") {
		if v := u.Query().Get("v"); v != "" {
			return v
		}
		parts := strings.Split(strings.TrimLeft(u.Path, "/"), "/")
		if len(parts) >= 2 && (parts[0] == "shorts" || parts[0] == "embed" || parts[0] == "live") {
			return parts[1]
		}
	}
	return ""
}

func resolveMaybeURL(raw, base string) string {
	if raw == "" {
		return ""
	}
	bu, err := url.Parse(base)
	if err != nil {
		return ""
	}
	ru, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	return bu.ResolveReference(ru).String()
}

func fetchLinkMetadata(rawURL string) linkMeta {
	norm := rawURL
	if !strings.HasPrefix(strings.ToLower(norm), "http://") && !strings.HasPrefix(strings.ToLower(norm), "https://") {
		norm = "https://" + norm
	}
	u, err := url.Parse(norm)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || isPrivateHost(u.Hostname()) {
		return linkMeta{}
	}

	key := u.String()
	previewMu.RLock()
	if cached, ok := previewCache[key]; ok {
		previewMu.RUnlock()
		return cached
	}
	previewMu.RUnlock()

	fav := "https://www.google.com/s2/favicons?domain=" + url.QueryEscape(u.Hostname()) + "&sz=64"
	res := linkMeta{FaviconURL: fav}

	client := &http.Client{Timeout: 8000 * time.Millisecond}
	host := strings.ToLower(u.Hostname())
	isYT := strings.Contains(host, "youtube.com") || host == "youtu.be"
	if isYT {
		if vid := extractYouTubeVideoID(u); vid != "" {
			res.ThumbnailURL = "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg"
		}
		if resp, err := client.Get("https://www.youtube.com/oembed?url=" + url.QueryEscape(key) + "&format=json"); err == nil {
			defer resp.Body.Close()
			if resp.StatusCode == 200 {
				var data struct {
					ThumbnailURL string `json:"thumbnail_url"`
					Title        string `json:"title"`
				}
				if json.NewDecoder(resp.Body).Decode(&data) == nil {
					if data.ThumbnailURL != "" {
						res.ThumbnailURL = data.ThumbnailURL
					}
					if data.Title != "" {
						res.Title = data.Title
					}
				}
			}
		}
	}

	// For non-YouTube URLs, OR YouTube channels/playlists where oembed didn't return a thumbnail or playlist video count
	listID := u.Query().Get("list")
	if !isYT || res.ThumbnailURL == "" || (isYT && listID != "") {
		scrapeURL := key
		maxRead := int64(150000)
		if isYT && listID != "" {
			scrapeURL = "https://www.youtube.com/playlist?list=" + url.QueryEscape(listID)
			maxRead = 3000000 // YouTube playlist HTML with ytInitialData is ~2.2MB
		}
		req, _ := http.NewRequest("GET", scrapeURL, nil)
		req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
		req.Header.Set("Accept-Language", "en-US,en;q=0.9")
		if resp, err := client.Do(req); err == nil {
			defer resp.Body.Close()
			ct := resp.Header.Get("Content-Type")
			if resp.StatusCode == 200 && strings.Contains(ct, "text/html") {
				b, _ := io.ReadAll(io.LimitReader(resp.Body, maxRead))
				html := string(b)
				finalURL := resp.Request.URL.String()
				if res.ThumbnailURL == "" {
					if m := ogImgRe1.FindStringSubmatch(html); len(m) > 1 {
						res.ThumbnailURL = resolveMaybeURL(stdhtml.UnescapeString(m[1]), finalURL)
					} else if m := ogImgRe2.FindStringSubmatch(html); len(m) > 1 {
						res.ThumbnailURL = resolveMaybeURL(stdhtml.UnescapeString(m[1]), finalURL)
					}
				}
				if res.Title == "" {
					if m := ogTitleRe1.FindStringSubmatch(html); len(m) > 1 {
						res.Title = strings.TrimSpace(stdhtml.UnescapeString(m[1]))
					} else if m := ogTitleRe2.FindStringSubmatch(html); len(m) > 1 {
						res.Title = strings.TrimSpace(stdhtml.UnescapeString(m[1]))
					}
				}
				if isYT && listID != "" {
					res.VideoCount = parsePlaylistVideoCount(html)
				}
				if !isYT {
					if m := iconRe1.FindStringSubmatch(html); len(m) > 1 {
						if u2 := resolveMaybeURL(stdhtml.UnescapeString(m[1]), finalURL); u2 != "" {
							res.FaviconURL = u2
						}
					} else if m := iconRe2.FindStringSubmatch(html); len(m) > 1 {
						if u2 := resolveMaybeURL(stdhtml.UnescapeString(m[1]), finalURL); u2 != "" {
							res.FaviconURL = u2
						}
					}
				}
			}
		}
	}

	previewMu.Lock()
	if len(previewCache) >= 500 {
		previewCache = make(map[string]linkMeta)
	}
	previewCache[key] = res
	previewMu.Unlock()
	return res
}

func handleListFolders(w http.ResponseWriter, r *http.Request) {
	cur, err := db.Get().Collection("folders").Find(r.Context(), bson.M{"user_id": auth.GetUserID(r)})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]map[string]any, 0, len(docs))
	for _, f := range docs {
		out = append(out, folderOut(f))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleCreateFolder(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Name     string  `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	name := strings.TrimSpace(b.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Folder name required")
		return
	}
	doc := bson.M{
		"user_id":    auth.GetUserID(r),
		"parent_id":  b.ParentID,
		"name":       name,
		"created_at": time.Now().UTC(),
	}
	res, err := db.Get().Collection("folders").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	httpx.WriteJSON(w, http.StatusCreated, folderOut(doc))
}

func handlePatchFolder(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("folderId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid folder ID")
		return
	}
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	upd := bson.M{}
	if n, ok := b["name"].(string); ok {
		upd["name"] = strings.TrimSpace(n)
	}
	if p, ok := b["parent_id"]; ok {
		upd["parent_id"] = p
	}
	var updated bson.M
	err = db.Get().Collection("folders").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": auth.GetUserID(r)},
		bson.M{"$set": upd},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Folder not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, folderOut(updated))
}

func handleDeleteFolder(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("folderId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid folder ID")
		return
	}
	res, err := db.Get().Collection("folders").DeleteOne(r.Context(), bson.M{"_id": oid, "user_id": auth.GetUserID(r)})
	if err != nil || res.DeletedCount == 0 {
		httpx.WriteError(w, http.StatusNotFound, "Folder not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func handleLinkPreview(w http.ResponseWriter, r *http.Request) {
	rawURL := strings.TrimSpace(r.URL.Query().Get("url"))
	if rawURL == "" {
		httpx.WriteJSON(w, http.StatusOK, linkMeta{})
		return
	}
	httpx.WriteJSON(w, http.StatusOK, fetchLinkMetadata(rawURL))
}

func handleListItems(w http.ResponseWriter, r *http.Request) {
	flt := bson.M{"user_id": auth.GetUserID(r)}
	if fid := r.URL.Query().Get("folder_id"); fid != "" {
		flt["folder_id"] = fid
	}
	cur, err := db.Get().Collection("file_items").Find(r.Context(), flt)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]map[string]any, 0, len(docs))
	for _, i := range docs {
		out = append(out, itemOut(i))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleCreateItem(w http.ResponseWriter, r *http.Request) {
	var b struct {
		FolderID     *string  `json:"folder_id"`
		Type         string   `json:"type"`
		Title        string   `json:"title"`
		Content      string   `json:"content"`
		URL          string   `json:"url"`
		Tags         []string `json:"tags"`
		ThumbnailURL string   `json:"thumbnail_url"`
		FaviconURL   string   `json:"favicon_url"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	typ := firstNonEmpty(b.Type, "note")
	title := firstNonEmpty(b.Title, "Untitled")
	thumb := b.ThumbnailURL
	fav := b.FaviconURL

	if typ == "link" && (strings.HasPrefix(strings.ToLower(b.URL), "http://") || strings.HasPrefix(strings.ToLower(b.URL), "https://")) {
		if u, err := url.Parse(b.URL); err == nil {
			if fav == "" && u.Hostname() != "" {
				fav = "https://www.google.com/s2/favicons?domain=" + url.QueryEscape(u.Hostname()) + "&sz=64"
			}
			if vid := extractYouTubeVideoID(u); thumb == "" && vid != "" {
				thumb = "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg"
			}
		}
	}

	if b.Tags == nil {
		b.Tags = []string{}
	}
	doc := bson.M{
		"user_id":       auth.GetUserID(r),
		"folder_id":     b.FolderID,
		"type":          typ,
		"title":         title,
		"content":       b.Content,
		"url":           b.URL,
		"tags":          b.Tags,
		"thumbnail_url": thumb,
		"favicon_url":   fav,
		"file_path":     nil,
		"updated_at":    time.Now().UTC(),
	}
	res, err := db.Get().Collection("file_items").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	httpx.WriteJSON(w, http.StatusCreated, itemOut(doc))

	if typ == "link" && b.URL != "" && thumb == "" {
		insertedID := res.InsertedID
		rawURL := b.URL
		go func() {
			meta := fetchLinkMetadata(rawURL)
			upd := bson.M{}
			if meta.ThumbnailURL != "" {
				upd["thumbnail_url"] = meta.ThumbnailURL
			}
			if meta.FaviconURL != "" {
				upd["favicon_url"] = meta.FaviconURL
			}
			if len(upd) > 0 {
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				_, _ = db.Get().Collection("file_items").UpdateOne(ctx, bson.M{"_id": insertedID}, bson.M{"$set": upd})
			}
		}()
	}
}

func handlePatchItem(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("itemId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid item ID")
		return
	}
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	upd := bson.M{"updated_at": time.Now().UTC()}
	for _, k := range []string{"folder_id", "title", "content", "url", "tags", "thumbnail_url", "favicon_url"} {
		if v, ok := b[k]; ok {
			upd[k] = v
		}
	}
	var updated bson.M
	err = db.Get().Collection("file_items").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": auth.GetUserID(r)},
		bson.M{"$set": upd},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Item not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, itemOut(updated))
}

func handleDeleteItem(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("itemId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid item ID")
		return
	}
	uid := auth.GetUserID(r)
	var item bson.M
	if err := db.Get().Collection("file_items").FindOne(r.Context(), bson.M{"_id": oid, "user_id": uid}).Decode(&item); err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Item not found")
		return
	}
	if fp := docStr(item, "file_path"); fp != "" {
		_ = os.Remove(fp)
	}
	_, _ = db.Get().Collection("file_items").DeleteOne(r.Context(), bson.M{"_id": oid})
	w.WriteHeader(http.StatusNoContent)
}

func handleUploadItem(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(25 << 20); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "File too large or invalid form")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "No file uploaded")
		return
	}
	defer file.Close()

	uid := auth.GetUserID(r)
	userDir := filepath.Join(UploadRoot(), uid)
	_ = os.MkdirAll(userDir, 0755)

	origName := filepath.Base(header.Filename)
	if origName == "" {
		origName = "upload"
	}
	safe := safeNameRe.ReplaceAllString(origName, "_")
	ext := strings.ToLower(filepath.Ext(safe))
	stem := strings.TrimSuffix(safe, ext)
	dest := safe
	counter := 1
	for {
		if _, err := os.Stat(filepath.Join(userDir, dest)); os.IsNotExist(err) {
			break
		}
		dest = fmt.Sprintf("%s_%d%s", stem, counter, ext)
		counter++
	}

	destPath := filepath.Join(userDir, dest)
	outFile, err := os.Create(destPath)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if _, err := io.Copy(outFile, file); err != nil {
		outFile.Close()
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	outFile.Close()

	itemType, ok := allowedExt[ext]
	if !ok {
		ct := header.Header.Get("Content-Type")
		if strings.HasPrefix(ct, "image/") {
			itemType = "image"
		} else if ct == "application/pdf" {
			itemType = "pdf"
		} else {
			itemType = "md"
		}
	}

	content := ""
	if itemType == "md" {
		if b, err := os.ReadFile(destPath); err == nil {
			content = string(b)
		}
	}

	var folderID any = nil
	if fid := r.FormValue("folder_id"); fid != "" {
		folderID = fid
	} else if fid := r.URL.Query().Get("folder_id"); fid != "" {
		folderID = fid
	}

	doc := bson.M{
		"user_id":    uid,
		"folder_id":  folderID,
		"type":       itemType,
		"title":      origName,
		"content":    content,
		"url":        fmt.Sprintf("/uploads/%s/%s", uid, dest),
		"tags":       []string{},
		"file_path":  destPath,
		"updated_at": time.Now().UTC(),
	}
	res, err := db.Get().Collection("file_items").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	httpx.WriteJSON(w, http.StatusCreated, itemOut(doc))
}

func handleDownloadItem(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("itemId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid item ID")
		return
	}
	var item bson.M
	if err := db.Get().Collection("file_items").FindOne(r.Context(), bson.M{"_id": oid, "user_id": auth.GetUserID(r)}).Decode(&item); err != nil {
		httpx.WriteError(w, http.StatusNotFound, "File not found")
		return
	}
	fp := docStr(item, "file_path")
	if fp == "" {
		httpx.WriteError(w, http.StatusNotFound, "File not found")
		return
	}
	if _, err := os.Stat(fp); os.IsNotExist(err) {
		httpx.WriteError(w, http.StatusNotFound, "File missing on disk")
		return
	}
	name := firstNonEmpty(docStr(item, "title"), filepath.Base(fp))
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, name))
	http.ServeFile(w, r, fp)
}
