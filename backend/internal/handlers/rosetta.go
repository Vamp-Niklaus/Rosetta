package handlers

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

var rosettaLangs = []string{"cpp", "java", "js", "python", "go"}
var nonAlnumRe = regexp.MustCompile(`[^a-z0-9]+`)

func RegisterRosettaRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/rosetta/sections", handleListRosettaSections)
	mux.HandleFunc("GET /api/v1/rosetta/settings", handleGetRosettaSettings)
	mux.HandleFunc("PUT /api/v1/rosetta/settings", auth.RequireRosettaEditor(handleSaveRosettaSettings))
	mux.HandleFunc("PUT /api/v1/rosetta/sections/reorder", auth.RequireRosettaEditor(handleReorderRosettaSections))
	mux.HandleFunc("PUT /api/v1/rosetta/entries/reorder", auth.RequireRosettaEditor(handleReorderRosettaEntries))
	mux.HandleFunc("POST /api/v1/rosetta/sections", auth.RequireRosettaEditor(handleCreateRosettaSection))
	mux.HandleFunc("PUT /api/v1/rosetta/sections/{id}", auth.RequireRosettaEditor(handleRenameRosettaSection))
	mux.HandleFunc("DELETE /api/v1/rosetta/sections/{id}", auth.RequireRosettaEditor(handleDeleteRosettaSection))
	mux.HandleFunc("POST /api/v1/rosetta/entries", auth.RequireRosettaEditor(handleCreateRosettaEntry))
	mux.HandleFunc("PUT /api/v1/rosetta/entries/{id}", auth.RequireRosettaEditor(handleUpdateRosettaEntry))
	mux.HandleFunc("DELETE /api/v1/rosetta/entries/{id}", auth.RequireRosettaEditor(handleDeleteRosettaEntry))
}

func isValidLang(k string) bool {
	for _, l := range rosettaLangs {
		if l == k {
			return true
		}
	}
	return false
}

func cleanCode(c map[string]any) map[string]string {
	out := make(map[string]string, len(rosettaLangs))
	for _, k := range rosettaLangs {
		s, _ := c[k].(string)
		if len(s) > 20000 {
			s = s[:20000]
		}
		out[k] = s
	}
	return out
}

func presentEntry(e bson.M) map[string]any {
	oid, _ := e["_id"].(bson.ObjectID)
	codeMap := make(map[string]string, len(rosettaLangs))
	var rawCode bson.M
	if m, ok := e["code"].(bson.M); ok {
		rawCode = m
	} else if d, ok := e["code"].(bson.D); ok {
		rawCode = bson.M{}
		for _, kv := range d {
			rawCode[kv.Key] = kv.Value
		}
	}
	for _, k := range rosettaLangs {
		v := ""
		if rawCode != nil {
			if s, ok := rawCode[k].(string); ok {
				v = s
			}
		}
		if v == "" {
			v = docStr(e, k)
		}
		codeMap[k] = v
	}
	return map[string]any{
		"_id":     oid.Hex(),
		"section": docStr(e, "section"),
		"title":   docStr(e, "title"),
		"note":    docStr(e, "note"),
		"code":    codeMap,
		"order":   docInt64(e, "order"),
	}
}

func normalizeLangOrder(order []string) []string {
	seen := make(map[string]bool)
	out := make([]string, 0, len(rosettaLangs))
	for _, k := range order {
		if isValidLang(k) && !seen[k] {
			seen[k] = true
			out = append(out, k)
		}
	}
	for _, k := range rosettaLangs {
		if !seen[k] {
			out = append(out, k)
		}
	}
	return out
}

func normalizeHiddenLangs(hidden []string) []string {
	seen := make(map[string]bool)
	out := make([]string, 0)
	for _, k := range hidden {
		if isValidLang(k) && !seen[k] {
			seen[k] = true
			out = append(out, k)
		}
	}
	if len(out) >= len(rosettaLangs) {
		out = out[:len(rosettaLangs)-1]
	}
	return out
}

func slugify(t string) string {
	s := strings.ToLower(t)
	s = nonAlnumRe.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		return "section"
	}
	return s
}

func uniqueSlug(ctx context.Context, title string) string {
	base := slugify(title)
	slug := base
	n := 2
	col := db.Get().Collection("rosetta_sections")
	for {
		var ex bson.M
		if col.FindOne(ctx, bson.M{"slug": slug}).Decode(&ex) != nil {
			return slug
		}
		slug = fmt.Sprintf("%s-%d", base, n)
		n++
	}
}

func handleListRosettaSections(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	d := db.Get()
	var (
		wg       sync.WaitGroup
		sections []bson.M
		entries  []bson.M
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		cur, err := d.Collection("rosetta_sections").Find(ctx, bson.M{}, options.Find().SetSort(bson.D{{Key: "order", Value: 1}}))
		if err == nil {
			_ = cur.All(ctx, &sections)
			cur.Close(ctx)
		}
	}()
	go func() {
		defer wg.Done()
		cur, err := d.Collection("rosetta_entries").Find(ctx, bson.M{}, options.Find().SetSort(bson.D{{Key: "order", Value: 1}, {Key: "createdAt", Value: 1}}))
		if err == nil {
			_ = cur.All(ctx, &entries)
			cur.Close(ctx)
		}
	}()
	wg.Wait()

	bySection := make(map[string][]map[string]any)
	for _, e := range entries {
		sec := docStr(e, "section")
		bySection[sec] = append(bySection[sec], presentEntry(e))
	}

	out := make([]map[string]any, 0, len(sections))
	for _, s := range sections {
		oid, _ := s["_id"].(bson.ObjectID)
		slug := docStr(s, "slug")
		ents := bySection[slug]
		if ents == nil {
			ents = []map[string]any{}
		}
		out = append(out, map[string]any{
			"_id":     oid.Hex(),
			"slug":    slug,
			"title":   docStr(s, "title"),
			"order":   docInt64(s, "order"),
			"entries": ents,
		})
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleGetRosettaSettings(w http.ResponseWriter, r *http.Request) {
	var doc bson.M
	_ = db.Get().Collection("rosetta_settings").FindOne(r.Context(), bson.M{"key": "ui"}).Decode(&doc)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"langOrder":   normalizeLangOrder(asStringSlice(doc["langOrder"])),
		"hiddenLangs": normalizeHiddenLangs(asStringSlice(doc["hiddenLangs"])),
	})
}

func handleSaveRosettaSettings(w http.ResponseWriter, r *http.Request) {
	var b struct {
		LangOrder   []string `json:"langOrder"`
		HiddenLangs []string `json:"hiddenLangs"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	lo := normalizeLangOrder(b.LangOrder)
	hl := normalizeHiddenLangs(b.HiddenLangs)
	_, _ = db.Get().Collection("rosetta_settings").UpdateOne(
		r.Context(),
		bson.M{"key": "ui"},
		bson.M{"$set": bson.M{"key": "ui", "langOrder": lo, "hiddenLangs": hl}},
		options.UpdateOne().SetUpsert(true),
	)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"langOrder": lo, "hiddenLangs": hl})
}

func handleReorderRosettaSections(w http.ResponseWriter, r *http.Request) {
	var b struct {
		IDs []string `json:"ids"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	models := make([]mongo.WriteModel, 0, len(b.IDs))
	for i, id := range b.IDs {
		if oid, err := bson.ObjectIDFromHex(id); err == nil {
			models = append(models, mongo.NewUpdateOneModel().SetFilter(bson.M{"_id": oid}).SetUpdate(bson.M{"$set": bson.M{"order": i}}))
		}
	}
	if len(models) > 0 {
		_, _ = db.Get().Collection("rosetta_sections").BulkWrite(r.Context(), models)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func handleReorderRosettaEntries(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Items []struct {
			ID      string `json:"id"`
			Section string `json:"section"`
			Order   int64  `json:"order"`
		} `json:"items"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	models := make([]mongo.WriteModel, 0, len(b.Items))
	for _, it := range b.Items {
		if oid, err := bson.ObjectIDFromHex(it.ID); err == nil {
			models = append(models, mongo.NewUpdateOneModel().SetFilter(bson.M{"_id": oid}).SetUpdate(bson.M{"$set": bson.M{"section": it.Section, "order": it.Order}}))
		}
	}
	if len(models) > 0 {
		_, _ = db.Get().Collection("rosetta_entries").BulkWrite(r.Context(), models)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func handleCreateRosettaSection(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Title string `json:"title"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	title := strings.TrimSpace(b.Title)
	if title == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Title is required")
		return
	}
	slug := uniqueSlug(r.Context(), title)
	order, _ := db.Get().Collection("rosetta_sections").CountDocuments(r.Context(), bson.M{})
	doc := bson.M{"slug": slug, "title": title, "order": order}
	res, err := db.Get().Collection("rosetta_sections").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"_id":     res.InsertedID.(bson.ObjectID).Hex(),
		"slug":    slug,
		"title":   title,
		"order":   order,
		"entries": []any{},
	})
}

func handleRenameRosettaSection(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid section id")
		return
	}
	var b struct {
		Title string `json:"title"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	title := strings.TrimSpace(b.Title)
	if title == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Title is required")
		return
	}
	var updated bson.M
	err = db.Get().Collection("rosetta_sections").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid},
		bson.M{"$set": bson.M{"title": title}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Section not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"_id":   oid.Hex(),
		"slug":  docStr(updated, "slug"),
		"title": docStr(updated, "title"),
		"order": docInt64(updated, "order"),
	})
}

func handleDeleteRosettaSection(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid section id")
		return
	}
	var sec bson.M
	if err := db.Get().Collection("rosetta_sections").FindOneAndDelete(r.Context(), bson.M{"_id": oid}).Decode(&sec); err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Section not found")
		return
	}
	_, _ = db.Get().Collection("rosetta_entries").DeleteMany(r.Context(), bson.M{"section": docStr(sec, "slug")})
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func handleCreateRosettaEntry(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Section string         `json:"section"`
		Title   string         `json:"title"`
		Note    string         `json:"note"`
		Code    map[string]any `json:"code"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	sec := strings.TrimSpace(b.Section)
	if sec == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Section is required")
		return
	}
	order, _ := db.Get().Collection("rosetta_entries").CountDocuments(r.Context(), bson.M{"section": sec})
	now := time.Now().UTC()
	doc := bson.M{
		"section":   sec,
		"title":     strings.TrimSpace(b.Title),
		"note":      b.Note,
		"code":      cleanCode(b.Code),
		"order":     order,
		"createdAt": now,
		"updatedAt": now,
	}
	res, err := db.Get().Collection("rosetta_entries").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	httpx.WriteJSON(w, http.StatusCreated, presentEntry(doc))
}

func handleUpdateRosettaEntry(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid entry id")
		return
	}
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	upd := bson.M{"updatedAt": time.Now().UTC()}
	if v, ok := b["title"].(string); ok {
		upd["title"] = v
	}
	if v, ok := b["note"].(string); ok {
		upd["note"] = v
	}
	if c, ok := b["code"].(map[string]any); ok {
		upd["code"] = cleanCode(c)
	}
	var updated bson.M
	err = db.Get().Collection("rosetta_entries").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid},
		bson.M{"$set": upd},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Entry not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, presentEntry(updated))
}

func handleDeleteRosettaEntry(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid entry id")
		return
	}
	res, err := db.Get().Collection("rosetta_entries").DeleteOne(r.Context(), bson.M{"_id": oid})
	if err != nil || res.DeletedCount == 0 {
		httpx.WriteError(w, http.StatusNotFound, "Entry not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
