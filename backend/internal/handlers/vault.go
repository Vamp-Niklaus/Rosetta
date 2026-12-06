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

func RegisterVaultRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/vault", auth.RequireUser(handleListVault))
	mux.HandleFunc("POST /api/v1/vault", auth.RequireUser(handleCreateVault))
	mux.HandleFunc("PATCH /api/v1/vault/{rowId}", auth.RequireUser(handlePatchVault))
	mux.HandleFunc("DELETE /api/v1/vault/{rowId}", auth.RequireUser(handleDeleteVault))
	mux.HandleFunc("POST /api/v1/vault/rekey", auth.RequireUser(handleRekeyVault))
}

func vaultOut(r bson.M) map[string]any {
	oid, _ := r["_id"].(bson.ObjectID)
	return map[string]any{
		"id":         oid.Hex(),
		"title":      docStr(r, "title"),
		"remark":     docStr(r, "remark"),
		"identity":   docStr(r, "identity"),
		"cipher":     docStr(r, "cipher"),
		"created_at": docTime(r, "created_at"),
	}
}

func handleListVault(w http.ResponseWriter, r *http.Request) {
	cur, err := db.Get().Collection("vault_rows").Find(r.Context(), bson.M{"user_id": auth.GetUserID(r)})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer cur.Close(r.Context())
	var docs []bson.M
	_ = cur.All(r.Context(), &docs)
	out := make([]map[string]any, 0, len(docs))
	for _, d := range docs {
		out = append(out, vaultOut(d))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleCreateVault(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Title    string `json:"title"`
		Remark   string `json:"remark"`
		Identity string `json:"identity"`
		Cipher   string `json:"cipher"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	now := time.Now().UTC()
	doc := bson.M{
		"user_id":    auth.GetUserID(r),
		"title":      b.Title,
		"remark":     b.Remark,
		"identity":   b.Identity,
		"cipher":     b.Cipher,
		"cipher_v2":  nil,
		"created_at": now,
	}
	res, err := db.Get().Collection("vault_rows").InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	doc["_id"] = res.InsertedID
	httpx.WriteJSON(w, http.StatusCreated, vaultOut(doc))
}

func handlePatchVault(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("rowId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid row ID")
		return
	}
	var b map[string]string
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	upd := bson.M{}
	for _, k := range []string{"title", "remark", "identity", "cipher"} {
		if v, ok := b[k]; ok {
			upd[k] = v
		}
	}
	var updated bson.M
	err = db.Get().Collection("vault_rows").FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": oid, "user_id": auth.GetUserID(r)},
		bson.M{"$set": upd},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusNotFound, "Row not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, vaultOut(updated))
}

func handleDeleteVault(w http.ResponseWriter, r *http.Request) {
	oid, err := bson.ObjectIDFromHex(r.PathValue("rowId"))
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid row ID")
		return
	}
	res, err := db.Get().Collection("vault_rows").DeleteOne(r.Context(), bson.M{"_id": oid, "user_id": auth.GetUserID(r)})
	if err != nil || res.DeletedCount == 0 {
		httpx.WriteError(w, http.StatusNotFound, "Row not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func handleRekeyVault(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []struct {
			ID        string `json:"id"`
			NewCipher string `json:"new_cipher"`
		} `json:"items"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	uid := auth.GetUserID(r)
	idMap := make(map[bson.ObjectID]string)
	oids := make([]bson.ObjectID, 0, len(body.Items))
	for _, it := range body.Items {
		if oid, err := bson.ObjectIDFromHex(it.ID); err == nil {
			idMap[oid] = it.NewCipher
			oids = append(oids, oid)
		}
	}
	col := db.Get().Collection("vault_rows")
	cur, err := col.Find(r.Context(), bson.M{"_id": bson.M{"$in": oids}, "user_id": uid})
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var rows []bson.M
	_ = cur.All(r.Context(), &rows)
	cur.Close(r.Context())
	if len(rows) != len(idMap) {
		httpx.WriteError(w, http.StatusBadRequest, "Some vault rows not found")
		return
	}
	for oid, nc := range idMap {
		_, _ = col.UpdateOne(r.Context(), bson.M{"_id": oid, "user_id": uid}, bson.M{"$set": bson.M{"cipher": nc, "cipher_v2": nil}})
	}
	cur2, _ := col.Find(r.Context(), bson.M{"_id": bson.M{"$in": oids}, "user_id": uid})
	defer cur2.Close(r.Context())
	var updated []bson.M
	_ = cur2.All(r.Context(), &updated)
	out := make([]map[string]any, 0, len(updated))
	for _, d := range updated {
		out = append(out, vaultOut(d))
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}
