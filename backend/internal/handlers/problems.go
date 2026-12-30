package handlers

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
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

type PracticeLink struct {
	Platform string `bson:"platform" json:"platform"`
	URL      string `bson:"url" json:"url"`
}

type ProblemOut struct {
	ID            string         `json:"id"`
	Category      string         `json:"category"`
	Subtopic      string         `json:"subtopic"`
	Title         string         `json:"title"`
	Platform      string         `json:"platform"`
	PracticeURL   string         `json:"practice_url"`
	ArticleURL    string         `json:"article_url"`
	YoutubeURL    string         `json:"youtube_url"`
	Difficulty    string         `json:"difficulty"`
	Status        string         `json:"status"`
	Starred       bool           `json:"starred"`
	Note          string         `json:"note"`
	Revision      string         `json:"revision"`
	Order         int64          `json:"order"`
	Algos         []string       `json:"algos"`
	Deleted       bool           `json:"deleted"`
	PracticeLinks []PracticeLink `json:"practice_links"`
	CreatedAt     time.Time      `json:"created_at"`
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

func asStringSlice(v any) []string {
	var raw []any
	switch arr := v.(type) {
	case bson.A:
		raw = arr
	case []any:
		raw = arr
	case []string:
		return arr
	default:
		return []string{}
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if s, ok := item.(string); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}

func asPracticeLinks(v any) []PracticeLink {
	var raw []any
	switch arr := v.(type) {
	case bson.A:
		raw = arr
	case []any:
		raw = arr
	case []PracticeLink:
		return arr
	default:
		return []PracticeLink{}
	}
	out := make([]PracticeLink, 0, len(raw))
	for _, item := range raw {
		switch m := item.(type) {
		case bson.D:
			var p, u string
			for _, kv := range m {
				if kv.Key == "platform" {
					p, _ = kv.Value.(string)
				} else if kv.Key == "url" {
					u, _ = kv.Value.(string)
				}
			}
			if p != "" || u != "" {
				out = append(out, PracticeLink{Platform: p, URL: u})
			}
		case bson.M:
			p, _ := m["platform"].(string)
			u, _ := m["url"].(string)
			if p != "" || u != "" {
				out = append(out, PracticeLink{Platform: p, URL: u})
			}
		case map[string]any:
			p, _ := m["platform"].(string)
			u, _ := m["url"].(string)
			if p != "" || u != "" {
				out = append(out, PracticeLink{Platform: p, URL: u})
			}
		}
	}
	return out
}

func docStr(m bson.M, key string) string {
	v, _ := m[key].(string)
	return v
}

func docBool(m bson.M, key string) bool {
	v, _ := m[key].(bool)
	return v
}

func docInt64(m bson.M, key string) int64 {
	switch v := m[key].(type) {
	case int64:
		return v
	case int32:
		return int64(v)
	case float64:
		return int64(v)
	case int:
		return int64(v)
	}
	return 0
}

func docTime(m bson.M, key string) time.Time {
	switch v := m[key].(type) {
	case bson.DateTime:
		return v.Time()
	case time.Time:
		return v
	}
	return time.Now().UTC()
}

func problemFromBson(m bson.M) ProblemOut {
	var id string
	if oid, ok := m["_id"].(bson.ObjectID); ok {
		id = oid.Hex()
	} else if s, ok := m["id"].(string); ok {
		id = s
	}

	cat := firstNonEmpty(docStr(m, "category"), docStr(m, "section"))
	sub := firstNonEmpty(docStr(m, "subtopic"), docStr(m, "subsection"))
	title := firstNonEmpty(docStr(m, "title"), docStr(m, "problem"))

	links := asPracticeLinks(m["practice_links"])
	if len(links) == 0 {
		links = asPracticeLinks(m["sources"])
	}
	algos := asStringSlice(m["algos"])
	if len(algos) == 0 {
		algos = asStringSlice(m["algorithms"])
	}

	plat := docStr(m, "platform")
	purl := docStr(m, "practice_url")
	if plat == "" && len(links) > 0 {
		plat = links[0].Platform
	}
	if purl == "" && len(links) > 0 {
		purl = links[0].URL
	}

	diff := docStr(m, "difficulty")
	if diff == "" {
		diff = "Medium"
	}
	status := docStr(m, "status")
	if status == "" {
		status = "unsolved"
	}
	rev := docStr(m, "revision")
	if rev == "" {
		rev = "Unrevised"
	}

	return ProblemOut{
		ID:            id,
		Category:      cat,
		Subtopic:      sub,
		Title:         title,
		Platform:      plat,
		PracticeURL:   purl,
		ArticleURL:    docStr(m, "article_url"),
		YoutubeURL:    docStr(m, "youtube_url"),
		Difficulty:    diff,
		Status:        status,
		Starred:       docBool(m, "starred"),
		Note:          docStr(m, "note"),
		Revision:      rev,
		Order:         docInt64(m, "order"),
		Algos:         algos,
		Deleted:       docBool(m, "deleted"),
		PracticeLinks: links,
		CreatedAt:     docTime(m, "created_at"),
	}
}

func RegisterProblemRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/problems/bootstrap", auth.RequireUser(handleProblemsBootstrap))
	mux.HandleFunc("GET /api/v1/problems", auth.RequireUser(handleListProblems))
	mux.HandleFunc("POST /api/v1/problems/seed", auth.RequireUser(handleSeedProblems))
	mux.HandleFunc("POST /api/v1/problems", auth.RequireUser(handleCreateProblem))
	mux.HandleFunc("DELETE /api/v1/problems/section/{categoryName}", auth.RequireUser(handleDeleteProblemSection))
	mux.HandleFunc("DELETE /api/v1/problems/all", auth.RequireUser(handleDeleteAllProblems))
	mux.HandleFunc("POST /api/v1/problems/empty-trash", auth.RequireUser(handleEmptyTrash))
	mux.HandleFunc("POST /api/v1/problems/restore-all", auth.RequireUser(handleRestoreAll))
	mux.HandleFunc("POST /api/v1/problems/bulk-status", auth.RequireUser(handleBulkStatus))
	mux.HandleFunc("POST /api/v1/problems/sync", auth.RequireUser(handleSyncProblems))
	mux.HandleFunc("GET /api/v1/problems/export", auth.RequireUser(handleExportProblems))
	mux.HandleFunc("PATCH /api/v1/problems/{id}", auth.RequireUser(handlePatchProblem))
	mux.HandleFunc("POST /api/v1/problems/{id}/restore", auth.RequireUser(handleRestoreProblem))
	mux.HandleFunc("DELETE /api/v1/problems/{id}", auth.RequireUser(handleDeleteProblem))
}

func loadProblemsJSONFallback() []bson.M {
	candidates := []string{"problems.json", "../problems.json"}
	var raw []byte
	for _, p := range candidates {
		if b, err := os.ReadFile(p); err == nil {
			raw = b
			break
		}
	}
	if len(raw) == 0 {
		return nil
	}

	var list []map[string]any
	if err := json.Unmarshal(raw, &list); err != nil {
		var wrapper struct {
			Problems []map[string]any `json:"problems"`
		}
		if err2 := json.Unmarshal(raw, &wrapper); err2 != nil {
			return nil
		}
		list = wrapper.Problems
	}

	out := make([]bson.M, 0, len(list))
	for idx, p := range list {
		title, _ := p["title"].(string)
		if title == "" {
			title, _ = p["problem"].(string)
		}
		title = strings.TrimSpace(title)
		if title == "" {
			continue
		}
		cat, _ := p["category"].(string)
		if cat == "" {
			cat = "ARRAY"
		}
		sub, _ := p["subtopic"].(string)
		if sub == "" {
			sub = "General"
		}
		diff, _ := p["difficulty"].(string)
		if diff == "" {
			diff = "Medium"
		}
		status, _ := p["status"].(string)
		if status == "" {
			if done, _ := p["done"].(bool); done {
				status = "done"
			} else {
				status = "unsolved"
			}
		}
		starred, _ := p["starred"].(bool)
		note, _ := p["note"].(string)
		if note == "" {
			note, _ = p["notes"].(string)
		}
		rev, _ := p["revision"].(string)
		if rev == "" {
			rev = "Unrevised"
		}
		art, _ := p["article_url"].(string)
		if art == "" {
			art, _ = p["article"].(string)
		}
		yt, _ := p["youtube_url"].(string)
		if yt == "" {
			yt, _ = p["youtube"].(string)
		}

		var links []PracticeLink
		if pl, ok := p["practice_links"].([]any); ok {
			for _, item := range pl {
				if m, ok := item.(map[string]any); ok {
					plat, _ := m["platform"].(string)
					u, _ := m["url"].(string)
					links = append(links, PracticeLink{Platform: plat, URL: u})
				}
			}
		} else if pr, ok := p["practice"].(map[string]any); ok {
			for k, urlsAny := range pr {
				plat := k
				switch k {
				case "leetcode":
					plat = "LeetCode"
				case "gfg":
					plat = "GeeksforGeeks"
				case "naukri", "code360":
					plat = "CodingNinjas"
				default:
					if len(k) > 0 {
						plat = strings.ToUpper(k[:1]) + k[1:]
					}
				}
				if urls, ok := urlsAny.([]any); ok {
					for _, uAny := range urls {
						if u, ok := uAny.(string); ok && u != "" {
							links = append(links, PracticeLink{Platform: plat, URL: u})
						}
					}
				}
			}
		}

		var algos []string
		for _, k := range []string{"algorithms", "algos"} {
			if arr, ok := p[k].([]any); ok && len(algos) == 0 {
				for _, v := range arr {
					if s, ok := v.(string); ok && s != "" {
						algos = append(algos, s)
					}
				}
			}
		}

		order := int64(idx + 1)
		if o, ok := p["order"].(float64); ok && o > 0 {
			order = int64(o)
		}

		out = append(out, bson.M{
			"category":       strings.TrimSpace(cat),
			"subtopic":       strings.TrimSpace(sub),
			"title":          title,
			"difficulty":     diff,
			"status":         status,
			"starred":        starred,
			"note":           note,
			"revision":       rev,
			"article_url":    strings.TrimSpace(art),
			"youtube_url":    strings.TrimSpace(yt),
			"practice_links": links,
			"algorithms":     algos,
			"order":          order,
		})
	}
	return out
}

func seedUserProblems(ctx context.Context, userID string, reset bool) (int, error) {
	d := db.Get()
	if !reset {
		c, err := d.Collection("problems").CountDocuments(ctx, bson.M{"user_id": userID})
		if err == nil && c > 0 {
			return 0, nil
		}
	} else {
		_, _ = d.Collection("problems").DeleteMany(ctx, bson.M{"user_id": userID})
		_, _ = d.Collection("categories").DeleteMany(ctx, bson.M{"user_id": userID})
		_, _ = d.Collection("subtopics").DeleteMany(ctx, bson.M{"user_id": userID})
	}

	var items []bson.M
	cur, err := d.Collection("default_problems").Find(ctx, bson.M{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	if err == nil {
		_ = cur.All(ctx, &items)
		cur.Close(ctx)
	}
	if len(items) == 0 {
		items = loadProblemsJSONFallback()
	}
	if len(items) == 0 {
		return 0, nil
	}

	now := time.Now().UTC()
	toInsert := make([]any, 0, len(items))
	catOrder := make([]string, 0, 32)
	catSubMap := make(map[string]map[string]bool)

	for i, item := range items {
		sec := strings.TrimSpace(firstNonEmpty(docStr(item, "section"), docStr(item, "category"), "Uncategorized"))
		sub := strings.TrimSpace(firstNonEmpty(docStr(item, "subsection"), docStr(item, "subtopic"), "General"))
		title := strings.TrimSpace(firstNonEmpty(docStr(item, "problem"), docStr(item, "title")))
		if title == "" {
			continue
		}

		sources := item["sources"]
		if sources == nil {
			sources = item["practice_links"]
		}
		if sources == nil {
			sources = []PracticeLink{}
		}
		algos := item["algorithms"]
		if algos == nil {
			algos = item["algos"]
		}
		if algos == nil {
			algos = []string{}
		}
		order := docInt64(item, "order")
		if order == 0 {
			order = int64(i + 1)
		}

		toInsert = append(toInsert, bson.M{
			"user_id":        userID,
			"section":        sec,
			"category":       sec,
			"subsection":     sub,
			"subtopic":       sub,
			"problem":        title,
			"title":          title,
			"difficulty":     firstNonEmpty(docStr(item, "difficulty"), "Medium"),
			"algorithms":     algos,
			"algos":          algos,
			"sources":        sources,
			"practice_links": sources,
			"article_url":    docStr(item, "article_url"),
			"youtube_url":    docStr(item, "youtube_url"),
			"status":         firstNonEmpty(docStr(item, "status"), "unsolved"),
			"starred":        docBool(item, "starred"),
			"revision":       firstNonEmpty(docStr(item, "revision"), "Unrevised"),
			"note":           docStr(item, "note"),
			"order":          order,
			"created_at":     now,
			"deleted":        false,
		})

		if _, ok := catSubMap[sec]; !ok {
			catOrder = append(catOrder, sec)
			catSubMap[sec] = make(map[string]bool)
		}
		if sub != "" {
			catSubMap[sec][sub] = true
		}
	}

	catDocs := make([]any, 0, len(catOrder))
	catIDMap := make(map[string]string, len(catOrder))
	for _, name := range catOrder {
		oid := bson.NewObjectID()
		catDocs = append(catDocs, bson.M{"_id": oid, "user_id": userID, "name": name, "created_at": now})
		catIDMap[name] = oid.Hex()
	}
	if len(catDocs) > 0 {
		_, _ = d.Collection("categories").InsertMany(ctx, catDocs)
	}

	subDocs := make([]any, 0, len(catOrder)*4)
	for catName, subs := range catSubMap {
		for sname := range subs {
			subDocs = append(subDocs, bson.M{
				"_id":         bson.NewObjectID(),
				"user_id":     userID,
				"category_id": catIDMap[catName],
				"name":        sname,
				"created_at":  now,
			})
		}
	}
	if len(subDocs) > 0 {
		_, _ = d.Collection("subtopics").InsertMany(ctx, subDocs)
	}
	if len(toInsert) > 0 {
		_, err := d.Collection("problems").InsertMany(ctx, toInsert)
		if err != nil {
			return 0, err
		}
	}
	return len(toInsert), nil
}

func ensureCatAndSub(ctx context.Context, userID, cat, sub string) {
	if cat == "" {
		return
	}
	d := db.Get()
	now := time.Now().UTC()
	var cDoc bson.M
	err := d.Collection("categories").FindOne(ctx, bson.M{"user_id": userID, "name": cat}).Decode(&cDoc)
	var cid string
	if err != nil {
		res, err2 := d.Collection("categories").InsertOne(ctx, bson.M{"user_id": userID, "name": cat, "created_at": now})
		if err2 == nil {
			cid = res.InsertedID.(bson.ObjectID).Hex()
		}
	} else if oid, ok := cDoc["_id"].(bson.ObjectID); ok {
		cid = oid.Hex()
	}

	if sub != "" && cid != "" {
		var sDoc bson.M
		if err := d.Collection("subtopics").FindOne(ctx, bson.M{"user_id": userID, "category_id": cid, "name": sub}).Decode(&sDoc); err != nil {
			_, _ = d.Collection("subtopics").InsertOne(ctx, bson.M{"user_id": userID, "category_id": cid, "name": sub, "created_at": now})
		}
	}
}

// typed BSON struct avoids slow bson.M map reflection on 1,275+ docs
type problemDoc struct {
	ID            bson.ObjectID  `bson:"_id"`
	Category      string         `bson:"category"`
	Section       string         `bson:"section"`
	Subtopic      string         `bson:"subtopic"`
	Subsection    string         `bson:"subsection"`
	Title         string         `bson:"title"`
	Problem       string         `bson:"problem"`
	Platform      string         `bson:"platform"`
	PracticeURL   string         `bson:"practice_url"`
	ArticleURL    string         `bson:"article_url"`
	YoutubeURL    string         `bson:"youtube_url"`
	Difficulty    string         `bson:"difficulty"`
	Status        string         `bson:"status"`
	Starred       bool           `bson:"starred"`
	Note          string         `bson:"note"`
	Revision      string         `bson:"revision"`
	Order         int64          `bson:"order"`
	Algos         []string       `bson:"algos"`
	Algorithms    []string       `bson:"algorithms"`
	Deleted       bool           `bson:"deleted"`
	PracticeLinks []PracticeLink `bson:"practice_links"`
	Sources       []PracticeLink `bson:"sources"`
	CreatedAt     time.Time      `bson:"created_at"`
}

func (p *problemDoc) toOut() ProblemOut {
	cat := firstNonEmpty(p.Category, p.Section)
	sub := firstNonEmpty(p.Subtopic, p.Subsection)
	title := firstNonEmpty(p.Title, p.Problem)
	links := p.PracticeLinks
	if len(links) == 0 {
		links = p.Sources
	}
	if links == nil {
		links = []PracticeLink{}
	}
	algos := p.Algos
	if len(algos) == 0 {
		algos = p.Algorithms
	}
	if algos == nil {
		algos = []string{}
	}
	plat := p.Platform
	purl := p.PracticeURL
	if plat == "" && len(links) > 0 {
		plat = links[0].Platform
	}
	if purl == "" && len(links) > 0 {
		purl = links[0].URL
	}
	return ProblemOut{
		ID:            p.ID.Hex(),
		Category:      cat,
		Subtopic:      sub,
		Title:         title,
		Platform:      plat,
		PracticeURL:   purl,
		ArticleURL:    p.ArticleURL,
		YoutubeURL:    p.YoutubeURL,
		Difficulty:    firstNonEmpty(p.Difficulty, "Medium"),
		Status:        firstNonEmpty(p.Status, "unsolved"),
		Starred:       p.Starred,
		Note:          p.Note,
		Revision:      firstNonEmpty(p.Revision, "Unrevised"),
		Order:         p.Order,
		Algos:         algos,
		Deleted:       p.Deleted,
		PracticeLinks: links,
		CreatedAt:     p.CreatedAt,
	}
}

var (
	bootstrapMu    sync.RWMutex
	bootstrapCache = make(map[string][]byte)
)

// InvalidateBootstrapCache clears a user's cached bootstrap JSON in RAM and removes the DB snapshot.
func InvalidateBootstrapCache(uid string) {
	bootstrapMu.Lock()
	delete(bootstrapCache, uid)
	bootstrapMu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_, _ = db.Get().Collection("sheet_snapshots").DeleteOne(ctx, bson.M{"user_id": uid})
	}()
}

var problemProjection = bson.M{
	"category": 1, "section": 1, "subtopic": 1, "subsection": 1,
	"title": 1, "problem": 1, "platform": 1, "practice_url": 1,
	"article_url": 1, "youtube_url": 1, "difficulty": 1, "status": 1,
	"starred": 1, "note": 1, "revision": 1, "order": 1,
	"algos": 1, "algorithms": 1, "deleted": 1,
	"practice_links": 1, "sources": 1, "created_at": 1,
}

// handleProblemsBootstrap fetches problems, trashedProblems, categories, subtopics, and uiState in parallel, with in-RAM caching!
func handleProblemsBootstrap(w http.ResponseWriter, r *http.Request) {
	uid := auth.GetUserID(r)

	bootstrapMu.RLock()
	if cached, ok := bootstrapCache[uid]; ok {
		bootstrapMu.RUnlock()
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(cached)
		return
	}
	bootstrapMu.RUnlock()

	ctx := r.Context()
	d := db.Get()

	// Fast-path: 1-document snapshot in MongoDB avoids scanning 1,280+ problem docs on cold Render restarts
	var snap struct {
		Raw []byte `bson:"raw"`
	}
	if err := d.Collection("sheet_snapshots").FindOne(ctx, bson.M{"user_id": uid}).Decode(&snap); err == nil && len(snap.Raw) > 2 {
		bootstrapMu.Lock()
		bootstrapCache[uid] = snap.Raw
		bootstrapMu.Unlock()
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(snap.Raw)
		return
	}

	fetchAll := func() ([]ProblemOut, []ProblemOut, []map[string]any, []map[string]any, map[string]any, error) {
		var (
			wg          sync.WaitGroup
			problemsErr error
			problems    = []ProblemOut{}
			trashed     = []ProblemOut{}
			categories  = []map[string]any{}
			subtopics   = []map[string]any{}
			uiState     = map[string]any{
				"active_mode":            "dsa",
				"selected_category_dsa":  "",
				"selected_category_algo": "",
				"collapsed_groups":       map[string]bool{},
			}
		)

		wg.Add(4)

		go func() {
			defer wg.Done()
			opts := options.Find().
				SetSort(bson.D{{Key: "order", Value: 1}}).
				SetBatchSize(2500).
				SetProjection(problemProjection)
			cur, err := d.Collection("problems").Find(ctx, bson.M{"user_id": uid}, opts)
			if err != nil {
				log.Printf("[bootstrap] problems find error for %s: %v", uid, err)
				problemsErr = err
				return
			}
			defer cur.Close(ctx)
			var docs []bson.M
			if err := cur.All(ctx, &docs); err != nil {
				log.Printf("[bootstrap] problems decode error for %s: %v", uid, err)
				problemsErr = err
				return
			}
			problems = make([]ProblemOut, 0, len(docs))
			for _, doc := range docs {
				out := problemFromBson(doc)
				if out.Deleted {
					trashed = append(trashed, out)
				} else {
					problems = append(problems, out)
				}
			}
		}()

		go func() {
			defer wg.Done()
			cur, err := d.Collection("categories").Find(ctx, bson.M{"user_id": uid}, options.Find().SetBatchSize(200))
			if err != nil {
				log.Printf("[bootstrap] categories find error for %s: %v", uid, err)
				return
			}
			defer cur.Close(ctx)
			var docs []bson.M
			if err := cur.All(ctx, &docs); err == nil {
				categories = make([]map[string]any, 0, len(docs))
				for _, doc := range docs {
					oid, _ := doc["_id"].(bson.ObjectID)
					categories = append(categories, map[string]any{
						"id":         oid.Hex(),
						"name":       docStr(doc, "name"),
						"created_at": docTime(doc, "created_at"),
					})
				}
			}
		}()

		go func() {
			defer wg.Done()
			cur, err := d.Collection("subtopics").Find(ctx, bson.M{"user_id": uid}, options.Find().SetBatchSize(500))
			if err != nil {
				log.Printf("[bootstrap] subtopics find error for %s: %v", uid, err)
				return
			}
			defer cur.Close(ctx)
			var docs []bson.M
			if err := cur.All(ctx, &docs); err == nil {
				subtopics = make([]map[string]any, 0, len(docs))
				for _, doc := range docs {
					oid, _ := doc["_id"].(bson.ObjectID)
					subtopics = append(subtopics, map[string]any{
						"id":          oid.Hex(),
						"category_id": docStr(doc, "category_id"),
						"name":        docStr(doc, "name"),
						"created_at":  docTime(doc, "created_at"),
					})
				}
			}
		}()

		go func() {
			defer wg.Done()
			var doc bson.M
			if err := d.Collection("user_ui_state").FindOne(ctx, bson.M{"user_id": uid}).Decode(&doc); err == nil {
				if m := docStr(doc, "active_mode"); m != "" {
					uiState["active_mode"] = m
				}
				uiState["selected_category_dsa"] = docStr(doc, "selected_category_dsa")
				uiState["selected_category_algo"] = docStr(doc, "selected_category_algo")
				if cg, ok := doc["collapsed_groups"]; ok && cg != nil {
					uiState["collapsed_groups"] = cg
				}
			}
		}()

		wg.Wait()
		return problems, trashed, categories, subtopics, uiState, problemsErr
	}

	problems, trashed, categories, subtopics, uiState, fetchErr := fetchAll()
	if fetchErr != nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "Database temporarily slow, please retry")
		return
	}
	if len(problems) == 0 && len(trashed) == 0 {
		if n, _ := seedUserProblems(ctx, uid, false); n > 0 {
			problems, trashed, categories, subtopics, uiState, fetchErr = fetchAll()
			if fetchErr != nil {
				httpx.WriteError(w, http.StatusServiceUnavailable, "Database temporarily slow, please retry")
				return
			}
		}
	}

	raw, err := json.Marshal(map[string]any{
		"problems":         problems,
		"trashed_problems": trashed,
		"categories":       categories,
		"subtopics":        subtopics,
		"ui_state":         uiState,
	})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if len(problems) > 0 || len(trashed) > 0 || len(categories) > 0 {
		bootstrapMu.Lock()
		if len(bootstrapCache) >= 200 {
			bootstrapCache = make(map[string][]byte)
		}
		bootstrapCache[uid] = raw
		bootstrapMu.Unlock()
	}

	if len(problems) > 0 || len(trashed) > 0 {
		rawCopy := raw
		go func() {
			sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_, _ = d.Collection("sheet_snapshots").UpdateOne(
				sctx,
				bson.M{"user_id": uid},
				bson.M{"$set": bson.M{"user_id": uid, "raw": rawCopy, "updated_at": time.Now().UTC()}},
				options.UpdateOne().SetUpsert(true),
			)
		}()
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func handleListProblems(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	uid := auth.GetUserID(r)
	q := r.URL.Query()
	deleted := q.Get("deleted")

	if deleted != "true" {
		c, _ := db.Get().Collection("problems").CountDocuments(ctx, bson.M{"user_id": uid})
		if c == 0 {
			_, _ = seedUserProblems(ctx, uid, false)
		}
	}

	flt := bson.M{"user_id": uid}
	if cat := q.Get("category"); cat != "" {
		flt["$or"] = []bson.M{{"category": cat}, {"section": cat}}
	}
	if status := q.Get("status"); status != "" {
		flt["status"] = status
	}
	if starred := q.Get("starred"); starred == "true" || starred == "false" {
		flt["starred"] = starred == "true"
	}
	if diff := q.Get("difficulty"); diff != "" {
		flt["difficulty"] = diff
	}
	if deleted == "true" {
		flt["deleted"] = true
	} else {
		flt["deleted"] = bson.M{"$ne": true}
	}

	cur, err := db.Get().Collection("problems").Find(ctx, flt, options.Find().SetSort(bson.D{{Key: "order", Value: 1}}))
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(ctx)

	var docs []bson.M
	if err := cur.All(ctx, &docs); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	out := make([]ProblemOut, 0, len(docs))
	for _, doc := range docs {
		out = append(out, problemFromBson(doc))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleSeedProblems(w http.ResponseWriter, r *http.Request) {
	reset := r.URL.Query().Get("reset") == "true"
	uid := auth.GetUserID(r)
	if !reset {
		c, _ := db.Get().Collection("problems").CountDocuments(r.Context(), bson.M{"user_id": uid})
		if c > 0 {
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "seeded_count": 0, "message": "Already seeded"})
			return
		}
	}
	n, err := seedUserProblems(r.Context(), uid, reset)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "seeded_count": n})
}

func handleCreateProblem(w http.ResponseWriter, r *http.Request) {
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	uid := auth.GetUserID(r)
	str := func(k string) string { v, _ := b[k].(string); return v }
	cat := firstNonEmpty(str("category"), str("section"), "Uncategorized")
	sub := firstNonEmpty(str("subtopic"), str("subsection"), "General")
	title := firstNonEmpty(str("title"), str("problem"))
	sources := b["practice_links"]
	if sources == nil {
		sources = b["sources"]
	}
	if sources == nil {
		sources = []any{}
	}
	algos := b["algos"]
	if algos == nil {
		algos = b["algorithms"]
	}
	if algos == nil {
		algos = []string{}
	}
	order := time.Now().UnixMilli()
	if o, ok := b["order"].(float64); ok {
		order = int64(o)
	}
	starred, _ := b["starred"].(bool)
	deleted, _ := b["deleted"].(bool)
	now := time.Now().UTC()

	doc := bson.M{
		"user_id":        uid,
		"category":       cat,
		"section":        cat,
		"subtopic":       sub,
		"subsection":     sub,
		"title":          title,
		"problem":        title,
		"platform":       str("platform"),
		"practice_url":   str("practice_url"),
		"article_url":    str("article_url"),
		"youtube_url":    str("youtube_url"),
		"difficulty":     firstNonEmpty(str("difficulty"), "Medium"),
		"status":         firstNonEmpty(str("status"), "unsolved"),
		"starred":        starred,
		"note":           str("note"),
		"revision":       firstNonEmpty(str("revision"), "Unrevised"),
		"order":          order,
		"practice_links": sources,
		"sources":        sources,
		"algos":          algos,
		"algorithms":     algos,
		"deleted":        deleted,
		"created_at":     now,
	}

	res, err := db.Get().Collection("problems").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	ensureCatAndSub(r.Context(), uid, cat, sub)
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusCreated, problemFromBson(doc))
}

func handleDeleteProblemSection(w http.ResponseWriter, r *http.Request) {
	catName := r.PathValue("categoryName")
	uid := auth.GetUserID(r)
	d := db.Get()
	_, _ = d.Collection("problems").UpdateMany(
		r.Context(),
		bson.M{"user_id": uid, "$or": []bson.M{{"category": catName}, {"section": catName}}},
		bson.M{"$set": bson.M{"deleted": true}},
	)
	var cat bson.M
	if err := d.Collection("categories").FindOne(r.Context(), bson.M{"user_id": uid, "name": catName}).Decode(&cat); err == nil {
		if oid, ok := cat["_id"].(bson.ObjectID); ok {
			_, _ = d.Collection("subtopics").DeleteMany(r.Context(), bson.M{"category_id": oid.Hex()})
			_, _ = d.Collection("categories").DeleteOne(r.Context(), bson.M{"_id": oid})
		}
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handleDeleteAllProblems(w http.ResponseWriter, r *http.Request) {
	uid := auth.GetUserID(r)
	d := db.Get()
	_, _ = d.Collection("problems").UpdateMany(r.Context(), bson.M{"user_id": uid}, bson.M{"$set": bson.M{"deleted": true}})
	_, _ = d.Collection("categories").DeleteMany(r.Context(), bson.M{"user_id": uid})
	_, _ = d.Collection("subtopics").DeleteMany(r.Context(), bson.M{"user_id": uid})
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handleEmptyTrash(w http.ResponseWriter, r *http.Request) {
	uid := auth.GetUserID(r)
	res, err := db.Get().Collection("problems").DeleteMany(r.Context(), bson.M{"user_id": uid, "deleted": true})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "deleted_count": res.DeletedCount})
}

func handleRestoreAll(w http.ResponseWriter, r *http.Request) {
	uid := auth.GetUserID(r)
	d := db.Get()
	_, _ = d.Collection("problems").UpdateMany(r.Context(), bson.M{"user_id": uid, "deleted": true}, bson.M{"$set": bson.M{"deleted": false}})
	cur, err := d.Collection("problems").Find(r.Context(), bson.M{"user_id": uid, "deleted": bson.M{"$ne": true}})
	if err == nil {
		defer cur.Close(r.Context())
		var docs []bson.M
		if cur.All(r.Context(), &docs) == nil {
			for _, p := range docs {
				ensureCatAndSub(r.Context(), uid, firstNonEmpty(docStr(p, "category"), docStr(p, "section")), firstNonEmpty(docStr(p, "subtopic"), docStr(p, "subsection")))
			}
		}
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handleBulkStatus(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs    []string `json:"ids"`
		Status string   `json:"status"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	oids := make([]bson.ObjectID, 0, len(body.IDs))
	for _, s := range body.IDs {
		if oid, err := bson.ObjectIDFromHex(s); err == nil {
			oids = append(oids, oid)
		}
	}
	if len(oids) == 0 {
		httpx.WriteJSON(w, http.StatusOK, []ProblemOut{})
		return
	}
	uid := auth.GetUserID(r)
	status := firstNonEmpty(body.Status, "unsolved")
	_, _ = db.Get().Collection("problems").UpdateMany(
		r.Context(),
		bson.M{"_id": bson.M{"$in": oids}, "user_id": uid},
		bson.M{"$set": bson.M{"status": status}},
	)
	InvalidateBootstrapCache(uid)
	cur, err := db.Get().Collection("problems").Find(r.Context(), bson.M{"_id": bson.M{"$in": oids}, "user_id": uid})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]ProblemOut, 0, len(docs))
	for _, doc := range docs {
		out = append(out, problemFromBson(doc))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleSyncProblems(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Problems []map[string]any `json:"problems"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	uid := auth.GetUserID(r)
	col := db.Get().Collection("problems")
	models := make([]mongo.WriteModel, 0, len(body.Problems))
	now := time.Now().UTC()

	for _, p := range body.Problems {
		str := func(k string) string { v, _ := p[k].(string); return v }
		title := firstNonEmpty(str("title"), str("problem"))
		if title == "" {
			continue
		}
		cat := firstNonEmpty(str("category"), str("section"), "Uncategorized")
		sub := firstNonEmpty(str("subtopic"), str("subsection"), "General")
		sources := p["practice_links"]
		if sources == nil {
			sources = p["practiceLinks"]
		}
		if sources == nil {
			sources = p["sources"]
		}
		if sources == nil {
			sources = []any{}
		}
		algos := p["algos"]
		if algos == nil {
			algos = p["algorithms"]
		}
		if algos == nil {
			algos = []string{}
		}
		starred, _ := p["starred"].(bool)
		deleted, _ := p["deleted"].(bool)

		m := mongo.NewUpdateOneModel().
			SetFilter(bson.M{"user_id": uid, "$or": []bson.M{{"title": title}, {"problem": title}}}).
			SetUpdate(bson.M{"$set": bson.M{
				"user_id":        uid,
				"category":       cat,
				"section":        cat,
				"subtopic":       sub,
				"subsection":     sub,
				"title":          title,
				"problem":        title,
				"difficulty":     firstNonEmpty(str("difficulty"), "Medium"),
				"status":         firstNonEmpty(str("status"), "unsolved"),
				"starred":        starred,
				"note":           str("note"),
				"revision":       firstNonEmpty(str("revision"), "Unrevised"),
				"article_url":    firstNonEmpty(str("article_url"), str("articleUrl")),
				"youtube_url":    firstNonEmpty(str("youtube_url"), str("youtubeUrl")),
				"practice_links": sources,
				"sources":        sources,
				"algos":          algos,
				"algorithms":     algos,
				"deleted":        deleted,
				"updated_at":     now,
			}}).
			SetUpsert(true)
		models = append(models, m)
	}

	if len(models) > 0 {
		_, _ = col.BulkWrite(r.Context(), models)
		InvalidateBootstrapCache(uid)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": "ok", "synced": len(models)})
}

func handleExportProblems(w http.ResponseWriter, r *http.Request) {
	uid := auth.GetUserID(r)
	cur, err := db.Get().Collection("problems").Find(r.Context(), bson.M{"user_id": uid}, options.Find().SetSort(bson.D{{Key: "order", Value: 1}}))
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	rows := make([]ProblemOut, 0, len(docs))
	for _, d := range docs {
		rows = append(rows, problemFromBson(d))
	}

	if r.URL.Query().Get("fmt") == "csv" {
		var buf bytes.Buffer
		cw := csv.NewWriter(&buf)
		_ = cw.Write([]string{"id", "category", "subtopic", "title", "platform", "difficulty", "status", "starred", "revision"})
		for _, row := range rows {
			st := "false"
			if row.Starred {
				st = "true"
			}
			_ = cw.Write([]string{row.ID, row.Category, row.Subtopic, row.Title, row.Platform, row.Difficulty, row.Status, st, row.Revision})
		}
		cw.Flush()
		w.Header().Set("Content-Type", "text/csv")
		w.Header().Set("Content-Disposition", "attachment; filename=problems.csv")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buf.Bytes())
		return
	}

	w.Header().Set("Content-Disposition", "attachment; filename=problems.json")
	httpx.WriteJSON(w, http.StatusOK, rows)
}

func handlePatchProblem(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid problem ID")
		return
	}
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	delete(b, "id")
	delete(b, "_id")
	delete(b, "user_id")

	if v, ok := b["category"]; ok {
		b["section"] = v
	} else if v, ok := b["section"]; ok {
		b["category"] = v
	}
	if v, ok := b["subtopic"]; ok {
		b["subsection"] = v
	} else if v, ok := b["subsection"]; ok {
		b["subtopic"] = v
	}
	if v, ok := b["title"]; ok {
		b["problem"] = v
	} else if v, ok := b["problem"]; ok {
		b["title"] = v
	}
	if v, ok := b["practice_links"]; ok {
		b["sources"] = v
	} else if v, ok := b["sources"]; ok {
		b["practice_links"] = v
	}
	if v, ok := b["algos"]; ok {
		b["algorithms"] = v
	} else if v, ok := b["algorithms"]; ok {
		b["algos"] = v
	}

	uid := auth.GetUserID(r)
	var updated bson.M
	err = db.Get().Collection("problems").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": uid},
		bson.M{"$set": b},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Problem not found")
		return
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, problemFromBson(updated))
}

func handleRestoreProblem(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid problem ID")
		return
	}
	uid := auth.GetUserID(r)
	var updated bson.M
	err = db.Get().Collection("problems").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": uid},
		bson.M{"$set": bson.M{"deleted": false}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Problem not found")
		return
	}
	ensureCatAndSub(r.Context(), uid, firstNonEmpty(docStr(updated, "category"), docStr(updated, "section")), firstNonEmpty(docStr(updated, "subtopic"), docStr(updated, "subsection")))
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, problemFromBson(updated))
}

func handleDeleteProblem(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid problem ID")
		return
	}
	uid := auth.GetUserID(r)
	if r.URL.Query().Get("permanent") == "true" {
		res, err := db.Get().Collection("problems").DeleteOne(r.Context(), bson.M{"_id": oid, "user_id": uid})
		if err != nil || res.DeletedCount == 0 {
			httpx.WriteError(w, http.StatusNotFound, "Problem not found")
			return
		}
	} else {
		res, err := db.Get().Collection("problems").UpdateOne(r.Context(), bson.M{"_id": oid, "user_id": uid}, bson.M{"$set": bson.M{"deleted": true}})
		if err != nil || res.MatchedCount == 0 {
			httpx.WriteError(w, http.StatusNotFound, "Problem not found")
			return
		}
	}
	InvalidateBootstrapCache(uid)
	w.WriteHeader(http.StatusNoContent)
}

var _ = filepath.Join
