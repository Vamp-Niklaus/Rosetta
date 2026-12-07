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

func RegisterEventRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/events", auth.RequireUser(handleListEvents))
	mux.HandleFunc("POST /api/v1/events", auth.RequireUser(handleCreateEvent))
	mux.HandleFunc("PATCH /api/v1/events/{id}", auth.RequireUser(handlePatchEvent))
	mux.HandleFunc("DELETE /api/v1/events/{id}", auth.RequireUser(handleDeleteEvent))
}

func eventOut(e bson.M) map[string]any {
	oid, _ := e["_id"].(bson.ObjectID)
	var year any = nil
	if y := docInt64(e, "year"); y > 0 {
		year = y
	}
	return map[string]any{
		"id":         oid.Hex(),
		"month":      docInt64(e, "month"),
		"day":        docInt64(e, "day"),
		"year":       year,
		"title":      docStr(e, "title"),
		"kind":       firstNonEmpty(docStr(e, "kind"), "special"),
		"note":       docStr(e, "note"),
		"created_at": docTime(e, "created_at"),
	}
}

func handleListEvents(w http.ResponseWriter, r *http.Request) {
	cur, err := db.Get().Collection("annual_events").Find(
		r.Context(),
		bson.M{"user_id": auth.GetUserID(r)},
		options.Find().SetSort(bson.D{{Key: "month", Value: 1}, {Key: "day", Value: 1}, {Key: "title", Value: 1}}),
	)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]map[string]any, 0, len(docs))
	for _, d := range docs {
		out = append(out, eventOut(d))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleCreateEvent(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Month int64  `json:"month"`
		Day   int64  `json:"day"`
		Year  *int64 `json:"year"`
		Title string `json:"title"`
		Kind  string `json:"kind"`
		Note  string `json:"note"`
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
	if b.Month < 1 || b.Month > 12 || b.Day < 1 || b.Day > 31 {
		httpx.WriteError(w, http.StatusBadRequest, "Valid month (1-12) and day (1-31) required")
		return
	}
	var yearVal any = nil
	if b.Year != nil && *b.Year > 0 {
		yearVal = *b.Year
	}
	doc := bson.M{
		"user_id":    auth.GetUserID(r),
		"month":      b.Month,
		"day":        b.Day,
		"year":       yearVal,
		"title":      title,
		"kind":       firstNonEmpty(strings.TrimSpace(b.Kind), "special"),
		"note":       strings.TrimSpace(b.Note),
		"created_at": time.Now().UTC(),
	}
	res, err := db.Get().Collection("annual_events").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	httpx.WriteJSON(w, http.StatusCreated, eventOut(doc))
}

func handlePatchEvent(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid event ID")
		return
	}
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	upd := bson.M{}
	if v, ok := b["month"]; ok {
		upd["month"] = v
	}
	if v, ok := b["day"]; ok {
		upd["day"] = v
	}
	if v, ok := b["year"]; ok {
		upd["year"] = v
	}
	if v, ok := b["title"].(string); ok {
		upd["title"] = strings.TrimSpace(v)
	}
	if v, ok := b["kind"].(string); ok {
		upd["kind"] = strings.TrimSpace(v)
	}
	if v, ok := b["note"].(string); ok {
		upd["note"] = strings.TrimSpace(v)
	}

	var updated bson.M
	err = db.Get().Collection("annual_events").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": auth.GetUserID(r)},
		bson.M{"$set": upd},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Event not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, eventOut(updated))
}

func handleDeleteEvent(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid event ID")
		return
	}
	res, err := db.Get().Collection("annual_events").DeleteOne(r.Context(), bson.M{"_id": oid, "user_id": auth.GetUserID(r)})
	if err != nil || res.DeletedCount == 0 {
		httpx.WriteError(w, http.StatusNotFound, "Event not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
