package handlers

import (
	"net/http"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

func RegisterSectionRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/sections", auth.RequireUser(handleListCategories))
	mux.HandleFunc("POST /api/v1/sections", auth.RequireUser(handleCreateCategory))
	mux.HandleFunc("PATCH /api/v1/sections/subtopics/{subtopicId}", auth.RequireUser(handleRenameSubtopic))
	mux.HandleFunc("DELETE /api/v1/sections/subtopics/{subtopicId}", auth.RequireUser(handleDeleteSubtopic))
	mux.HandleFunc("PATCH /api/v1/sections/{categoryId}", auth.RequireUser(handleRenameCategory))
	mux.HandleFunc("DELETE /api/v1/sections/{categoryId}", auth.RequireUser(handleDeleteCategory))
	mux.HandleFunc("GET /api/v1/sections/{categoryId}/subtopics", auth.RequireUser(handleListSubtopics))
	mux.HandleFunc("POST /api/v1/sections/{categoryId}/subtopics", auth.RequireUser(handleCreateSubtopic))
}

func handleListCategories(w http.ResponseWriter, r *http.Request) {
	cur, err := db.Get().Collection("categories").Find(r.Context(), bson.M{"user_id": auth.GetUserID(r)})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]map[string]any, 0, len(docs))
	for _, c := range docs {
		oid, _ := c["_id"].(bson.ObjectID)
		out = append(out, map[string]any{
			"id":         oid.Hex(),
			"name":       docStr(c, "name"),
			"created_at": docTime(c, "created_at"),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleCreateCategory(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Name string `json:"name"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	name := strings.TrimSpace(b.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Name is required")
		return
	}
	uid := auth.GetUserID(r)
	col := db.Get().Collection("categories")
	var ex bson.M
	if col.FindOne(r.Context(), bson.M{"user_id": uid, "name": name}).Decode(&ex) == nil {
		httpx.WriteError(w, http.StatusBadRequest, "Section already exists")
		return
	}
	now := time.Now().UTC()
	res, err := col.InsertOne(r.Context(), bson.M{"user_id": uid, "name": name, "created_at": now})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"id":         res.InsertedID.(bson.ObjectID).Hex(),
		"name":       name,
		"created_at": now,
	})
}

func handleRenameCategory(w http.ResponseWriter, r *http.Request) {
	cidHex := r.PathValue("categoryId")
	oid, err := bson.ObjectIDFromHex(cidHex)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid ID")
		return
	}
	var b struct {
		Name string `json:"name"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	name := strings.TrimSpace(b.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Name is required")
		return
	}
	uid := auth.GetUserID(r)
	d := db.Get()
	var ex bson.M
	if d.Collection("categories").FindOne(r.Context(), bson.M{"user_id": uid, "name": name}).Decode(&ex) == nil {
		if exID, ok := ex["_id"].(bson.ObjectID); ok && exID.Hex() != cidHex {
			httpx.WriteError(w, http.StatusBadRequest, "Section name already in use")
			return
		}
	}
	var oldCat bson.M
	if d.Collection("categories").FindOne(r.Context(), bson.M{"_id": oid, "user_id": uid}).Decode(&oldCat) != nil {
		httpx.WriteError(w, http.StatusNotFound, "Section not found")
		return
	}
	var updated bson.M
	_ = d.Collection("categories").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": uid},
		bson.M{"$set": bson.M{"name": name}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)

	oldName := docStr(oldCat, "name")
	if oldName != name {
		_, _ = d.Collection("problems").UpdateMany(
			r.Context(),
			bson.M{"user_id": uid, "$or": []bson.M{{"category": oldName}, {"section": oldName}}},
			bson.M{"$set": bson.M{"category": name, "section": name}},
		)
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"id":         oid.Hex(),
		"name":       docStr(updated, "name"),
		"created_at": docTime(updated, "created_at"),
	})
}

func handleDeleteCategory(w http.ResponseWriter, r *http.Request) {
	cidHex := r.PathValue("categoryId")
	oid, err := bson.ObjectIDFromHex(cidHex)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid ID")
		return
	}
	uid := auth.GetUserID(r)
	d := db.Get()
	var cat bson.M
	if d.Collection("categories").FindOne(r.Context(), bson.M{"_id": oid, "user_id": uid}).Decode(&cat) != nil {
		httpx.WriteError(w, http.StatusNotFound, "Section not found")
		return
	}
	_, _ = d.Collection("subtopics").DeleteMany(r.Context(), bson.M{"category_id": cidHex})
	_, _ = d.Collection("categories").DeleteOne(r.Context(), bson.M{"_id": oid})
	InvalidateBootstrapCache(uid)
	w.WriteHeader(http.StatusNoContent)
}

func handleListSubtopics(w http.ResponseWriter, r *http.Request) {
	cidHex := r.PathValue("categoryId")
	cur, err := db.Get().Collection("subtopics").Find(r.Context(), bson.M{"category_id": cidHex, "user_id": auth.GetUserID(r)})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]map[string]any, 0, len(docs))
	for _, s := range docs {
		oid, _ := s["_id"].(bson.ObjectID)
		out = append(out, map[string]any{
			"id":          oid.Hex(),
			"category_id": docStr(s, "category_id"),
			"name":        docStr(s, "name"),
			"created_at":  docTime(s, "created_at"),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleCreateSubtopic(w http.ResponseWriter, r *http.Request) {
	cidHex := r.PathValue("categoryId")
	coid, err := bson.ObjectIDFromHex(cidHex)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid category ID")
		return
	}
	uid := auth.GetUserID(r)
	d := db.Get()
	var cat bson.M
	if d.Collection("categories").FindOne(r.Context(), bson.M{"_id": coid, "user_id": uid}).Decode(&cat) != nil {
		httpx.WriteError(w, http.StatusNotFound, "Parent section not found")
		return
	}
	var b struct {
		Name string `json:"name"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	name := strings.TrimSpace(b.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Subtopic name required")
		return
	}
	var ex bson.M
	if d.Collection("subtopics").FindOne(r.Context(), bson.M{"category_id": cidHex, "name": name}).Decode(&ex) == nil {
		httpx.WriteError(w, http.StatusBadRequest, "Subtopic already exists")
		return
	}
	now := time.Now().UTC()
	res, err := d.Collection("subtopics").InsertOne(r.Context(), bson.M{
		"user_id":     uid,
		"category_id": cidHex,
		"name":        name,
		"created_at":  now,
	})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"id":          res.InsertedID.(bson.ObjectID).Hex(),
		"category_id": cidHex,
		"name":        name,
		"created_at":  now,
	})
}

func handleRenameSubtopic(w http.ResponseWriter, r *http.Request) {
	sidHex := r.PathValue("subtopicId")
	oid, err := bson.ObjectIDFromHex(sidHex)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid ID")
		return
	}
	uid := auth.GetUserID(r)
	d := db.Get()
	var sub bson.M
	if d.Collection("subtopics").FindOne(r.Context(), bson.M{"_id": oid, "user_id": uid}).Decode(&sub) != nil {
		httpx.WriteError(w, http.StatusNotFound, "Subtopic not found")
		return
	}
	var b struct {
		Name string `json:"name"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	name := strings.TrimSpace(b.Name)
	if name == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Name required")
		return
	}
	cidHex := docStr(sub, "category_id")
	var ex bson.M
	if d.Collection("subtopics").FindOne(r.Context(), bson.M{"category_id": cidHex, "name": name}).Decode(&ex) == nil {
		if exID, ok := ex["_id"].(bson.ObjectID); ok && exID.Hex() != sidHex {
			httpx.WriteError(w, http.StatusBadRequest, "Subtopic name already in use")
			return
		}
	}
	var updated bson.M
	_ = d.Collection("subtopics").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid},
		bson.M{"$set": bson.M{"name": name}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)

	if coid, err := bson.ObjectIDFromHex(cidHex); err == nil {
		var cat bson.M
		if d.Collection("categories").FindOne(r.Context(), bson.M{"_id": coid}).Decode(&cat) == nil {
			catName := docStr(cat, "name")
			oldSub := docStr(sub, "name")
			if oldSub != name {
				_, _ = d.Collection("problems").UpdateMany(
					r.Context(),
					bson.M{
						"user_id": uid,
						"$and": []bson.M{
							{"$or": []bson.M{{"category": catName}, {"section": catName}}},
							{"$or": []bson.M{{"subtopic": oldSub}, {"subsection": oldSub}}},
						},
					},
					bson.M{"$set": bson.M{"subtopic": name, "subsection": name}},
				)
			}
		}
	}

	InvalidateBootstrapCache(uid)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"id":          oid.Hex(),
		"category_id": docStr(updated, "category_id"),
		"name":        docStr(updated, "name"),
		"created_at":  docTime(updated, "created_at"),
	})
}

func handleDeleteSubtopic(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("subtopicId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid ID")
		return
	}
	uid := auth.GetUserID(r)
	res, err := db.Get().Collection("subtopics").DeleteOne(r.Context(), bson.M{"_id": oid, "user_id": uid})
	if err != nil || res.DeletedCount == 0 {
		httpx.WriteError(w, http.StatusNotFound, "Subtopic not found")
		return
	}
	InvalidateBootstrapCache(uid)
	w.WriteHeader(http.StatusNoContent)
}
