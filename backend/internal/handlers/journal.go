package handlers

import (
	"net/http"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

func RegisterJournalRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/journal", auth.RequireUser(handleListJournal))
	mux.HandleFunc("PUT /api/v1/journal/{date}", auth.RequireUser(handleUpsertJournal))
	mux.HandleFunc("DELETE /api/v1/journal/{date}", auth.RequireUser(handleDeleteJournal))
}

func journalOut(e bson.M) map[string]any {
	oid, _ := e["_id"].(bson.ObjectID)
	mood := docInt64(e, "mood")
	if mood == 0 {
		mood = 3
	}
	hours, _ := e["hours"].(float64)
	if hours == 0 {
		hours = float64(docInt64(e, "hours"))
	}
	return map[string]any{
		"id":              oid.Hex(),
		"date":            docStr(e, "date"),
		"content":         docStr(e, "content"),
		"problems_solved": docInt64(e, "problems_solved"),
		"mood":            mood,
		"hours":           hours,
		"updated_at":      docTime(e, "updated_at"),
	}
}

func handleListJournal(w http.ResponseWriter, r *http.Request) {
	cur, err := db.Get().Collection("journal_entries").Find(
		r.Context(),
		bson.M{"user_id": auth.GetUserID(r)},
		options.Find().SetSort(bson.D{{Key: "date", Value: -1}}),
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
		out = append(out, journalOut(d))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleUpsertJournal(w http.ResponseWriter, r *http.Request) {
	date := r.PathValue("date")
	var b struct {
		Content        string  `json:"content"`
		ProblemsSolved int64   `json:"problems_solved"`
		Mood           int64   `json:"mood"`
		Hours          float64 `json:"hours"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	if b.Mood == 0 {
		b.Mood = 3
	}
	uid := auth.GetUserID(r)
	var updated bson.M
	err := db.Get().Collection("journal_entries").FindOneAndUpdate(
		r.Context(),
		bson.M{"user_id": uid, "date": date},
		bson.M{
			"$set": bson.M{
				"content":         b.Content,
				"problems_solved": b.ProblemsSolved,
				"mood":            b.Mood,
				"hours":           b.Hours,
				"updated_at":      time.Now().UTC(),
			},
			"$setOnInsert": bson.M{"user_id": uid, "date": date},
		},
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	httpx.WriteJSON(w, http.StatusOK, journalOut(updated))
}

func handleDeleteJournal(w http.ResponseWriter, r *http.Request) {
	res, err := db.Get().Collection("journal_entries").DeleteOne(r.Context(), bson.M{"user_id": auth.GetUserID(r), "date": r.PathValue("date")})
	if err != nil || res.DeletedCount == 0 {
		httpx.WriteError(w, http.StatusNotFound, "Entry not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
