package handlers

import (
	"net/http"
	"strings"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

func RegisterSettingsRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/settings/profile", auth.RequireUserDoc(handleMe))
	mux.HandleFunc("PATCH /api/v1/settings/profile", auth.RequireUserDoc(handlePatchProfile))
	mux.HandleFunc("PATCH /api/v1/settings/password", auth.RequireUserDoc(handleChangePassword))
	mux.HandleFunc("GET /api/v1/settings/ui-state", auth.RequireUser(handleGetUIState))
	mux.HandleFunc("PATCH /api/v1/settings/ui-state", auth.RequireUser(handlePatchUIState))
}

func handlePatchProfile(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Email string `json:"email"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	email := strings.ToLower(strings.TrimSpace(b.Email))
	if email == "" || !strings.Contains(email, "@") {
		httpx.WriteError(w, http.StatusBadRequest, "Valid email required")
		return
	}
	u := auth.GetUser(r)
	col := db.Get().Collection("users")
	var ex auth.UserDoc
	if col.FindOne(r.Context(), bson.M{"email": email, "_id": bson.M{"$ne": u.ID}}).Decode(&ex) == nil {
		httpx.WriteError(w, http.StatusBadRequest, "Email already in use")
		return
	}
	var updated auth.UserDoc
	err := col.FindOneAndUpdate(
		r.Context(),
		bson.M{"_id": u.ID},
		bson.M{"$set": bson.M{"email": email}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"id":          updated.ID.Hex(),
		"email":       updated.Email,
		"is_verified": updated.IsVerified,
		"is_admin":    auth.IsAdminUser(&updated),
		"created_at":  updated.CreatedAt,
	})
}

func handleChangePassword(w http.ResponseWriter, r *http.Request) {
	var b struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	u := auth.GetUser(r)
	if u.GoogleID != "" && u.HashedPassword == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Google signed-in accounts don't have a password")
		return
	}
	if !auth.VerifyPassword(b.CurrentPassword, u.HashedPassword) {
		httpx.WriteError(w, http.StatusBadRequest, "Current password is incorrect")
		return
	}
	if len(b.NewPassword) < 8 {
		httpx.WriteError(w, http.StatusBadRequest, "New password must be at least 8 characters")
		return
	}
	hashed, err := auth.HashPassword(b.NewPassword)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "Failed to hash password")
		return
	}
	_, _ = db.Get().Collection("users").UpdateOne(r.Context(), bson.M{"_id": u.ID}, bson.M{"$set": bson.M{"hashed_password": hashed}})
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"detail": "Password updated"})
}

func handleGetUIState(w http.ResponseWriter, r *http.Request) {
	var doc bson.M
	_ = db.Get().Collection("user_ui_state").FindOne(r.Context(), bson.M{"user_id": auth.GetUserID(r)}).Decode(&doc)
	cg := doc["collapsed_groups"]
	if cg == nil {
		cg = map[string]bool{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"active_mode":            firstNonEmpty(docStr(doc, "active_mode"), "dsa"),
		"selected_category_dsa":  docStr(doc, "selected_category_dsa"),
		"selected_category_algo": docStr(doc, "selected_category_algo"),
		"collapsed_groups":       cg,
	})
}

func handlePatchUIState(w http.ResponseWriter, r *http.Request) {
	var b map[string]any
	if err := httpx.ReadJSON(r, &b); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	uid := auth.GetUserID(r)
	upd := bson.M{}
	for _, k := range []string{"active_mode", "selected_category_dsa", "selected_category_algo", "collapsed_groups"} {
		if v, ok := b[k]; ok {
			upd[k] = v
		}
	}
	if len(upd) == 0 {
		handleGetUIState(w, r)
		return
	}
	upd["user_id"] = uid
	var updated bson.M
	_ = db.Get().Collection("user_ui_state").FindOneAndUpdate(
		r.Context(),
		bson.M{"user_id": uid},
		bson.M{"$set": upd},
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After),
	).Decode(&updated)
	InvalidateBootstrapCache(uid)
	cg := updated["collapsed_groups"]
	if cg == nil {
		cg = map[string]bool{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"active_mode":            firstNonEmpty(docStr(updated, "active_mode"), "dsa"),
		"selected_category_dsa":  docStr(updated, "selected_category_dsa"),
		"selected_category_algo": docStr(updated, "selected_category_algo"),
		"collapsed_groups":       cg,
	})
}
