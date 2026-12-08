package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

func setRefreshCookie(w http.ResponseWriter, r *http.Request, token string) {
	isProd := os.Getenv("NODE_ENV") == "production" ||
		r.TLS != nil ||
		strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	sameSite := http.SameSiteLaxMode
	if isProd {
		sameSite = http.SameSiteNoneMode
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "refresh_token",
		Value:    token,
		Path:     "/",
		MaxAge:   90 * 24 * 3600,
		HttpOnly: true,
		Secure:   isProd,
		SameSite: sameSite,
	})
}

func RegisterAuthRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/auth/register", handleRegister)
	mux.HandleFunc("POST /api/v1/auth/login", handleLogin)
	mux.HandleFunc("POST /api/v1/auth/google", handleGoogleLogin)
	mux.HandleFunc("POST /api/v1/auth/refresh", handleRefresh)
	mux.HandleFunc("POST /api/v1/auth/logout", handleLogout)
	mux.HandleFunc("GET /api/v1/auth/me", auth.RequireUserDoc(handleMe))
}

func handleRegister(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))
	if email == "" || !strings.Contains(email, "@") {
		httpx.WriteError(w, http.StatusBadRequest, "Valid email required")
		return
	}
	if len(body.Password) < 6 {
		httpx.WriteError(w, http.StatusBadRequest, "Password must be at least 6 characters")
		return
	}

	col := db.Get().Collection("users")
	var existing auth.UserDoc
	if err := col.FindOne(r.Context(), bson.M{"email": email}).Decode(&existing); err == nil {
		httpx.WriteError(w, http.StatusBadRequest, "Email already registered")
		return
	}

	hashed, err := auth.HashPassword(body.Password)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "Failed to hash password")
		return
	}

	doc := bson.M{
		"email":           email,
		"hashed_password": hashed,
		"is_verified":     true,
		"google_id":       nil,
		"created_at":      time.Now().UTC(),
	}
	res, err := col.InsertOne(r.Context(), doc)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "Failed to create account")
		return
	}

	oid := res.InsertedID.(bson.ObjectID)
	uid := oid.Hex()
	acc, _ := auth.CreateAccessToken(uid)
	ref, _ := auth.CreateRefreshToken(uid)
	setRefreshCookie(w, r, ref)
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"access_token":  acc,
		"token_type":    "bearer",
		"refresh_token": ref,
	})
}

func handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))
	if email == "" || body.Password == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Email and password required")
		return
	}

	var u auth.UserDoc
	err := db.Get().Collection("users").FindOne(r.Context(), bson.M{"email": email}).Decode(&u)
	if err != nil || !auth.VerifyPassword(body.Password, u.HashedPassword) {
		httpx.WriteError(w, http.StatusUnauthorized, "Invalid email or password")
		return
	}

	uid := u.ID.Hex()
	acc, _ := auth.CreateAccessToken(uid)
	ref, _ := auth.CreateRefreshToken(uid)
	setRefreshCookie(w, r, ref)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  acc,
		"token_type":    "bearer",
		"refresh_token": ref,
	})
}

func handleGoogleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDToken string `json:"id_token"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil || body.IDToken == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Missing id_token")
		return
	}

	resp, err := http.Get("https://oauth2.googleapis.com/tokeninfo?id_token=" + url.QueryEscape(body.IDToken))
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			resp.Body.Close()
		}
		httpx.WriteError(w, http.StatusUnauthorized, "Invalid Google token")
		return
	}
	defer resp.Body.Close()

	var payload struct {
		Aud   string `json:"aud"`
		Email string `json:"email"`
		Sub   string `json:"sub"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		httpx.WriteError(w, http.StatusUnauthorized, "Invalid Google token")
		return
	}
	if cid := os.Getenv("GOOGLE_CLIENT_ID"); cid != "" && payload.Aud != cid {
		httpx.WriteError(w, http.StatusUnauthorized, "Google token audience mismatch")
		return
	}
	email := strings.ToLower(strings.TrimSpace(payload.Email))
	if email == "" {
		httpx.WriteError(w, http.StatusBadRequest, "Google token missing email")
		return
	}

	var u auth.UserDoc
	opts := options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After)
	err = db.Get().Collection("users").FindOneAndUpdate(
		r.Context(),
		bson.M{"email": email},
		bson.M{
			"$setOnInsert": bson.M{"created_at": time.Now().UTC(), "hashed_password": nil},
			"$set":         bson.M{"google_id": payload.Sub, "is_verified": true},
		},
		opts,
	).Decode(&u)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "Failed to sign in with Google")
		return
	}

	uid := u.ID.Hex()
	acc, _ := auth.CreateAccessToken(uid)
	ref, _ := auth.CreateRefreshToken(uid)
	setRefreshCookie(w, r, ref)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  acc,
		"token_type":    "bearer",
		"refresh_token": ref,
	})
}

func handleRefresh(w http.ResponseWriter, r *http.Request) {
	var body struct {
		RefreshToken string `json:"refresh_token"`
	}
	_ = httpx.ReadJSON(r, &body)

	raw := strings.TrimSpace(body.RefreshToken)
	if raw == "" {
		if c, err := r.Cookie("refresh_token"); err == nil {
			raw = c.Value
		}
	}
	if raw == "" {
		httpx.WriteError(w, http.StatusUnauthorized, "Missing refresh token")
		return
	}

	claims := auth.DecodeToken(raw)
	if claims == nil {
		httpx.WriteError(w, http.StatusUnauthorized, "Invalid refresh token")
		return
	}
	typ, _ := claims["type"].(string)
	sub, _ := claims["sub"].(string)
	oid, err := bson.ObjectIDFromHex(sub)
	if typ != "refresh" || err != nil {
		httpx.WriteError(w, http.StatusUnauthorized, "Invalid refresh token")
		return
	}

	var u auth.UserDoc
	if err := db.Get().Collection("users").FindOne(r.Context(), bson.M{"_id": oid}).Decode(&u); err != nil {
		httpx.WriteError(w, http.StatusUnauthorized, "User not found")
		return
	}

	uid := u.ID.Hex()
	acc, _ := auth.CreateAccessToken(uid)
	ref, _ := auth.CreateRefreshToken(uid)
	setRefreshCookie(w, r, ref)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  acc,
		"token_type":    "bearer",
		"refresh_token": ref,
	})
}

func handleLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     "refresh_token",
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
	})
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func handleMe(w http.ResponseWriter, r *http.Request) {
	u := auth.GetUser(r)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"id":          u.ID.Hex(),
		"email":       u.Email,
		"is_verified": u.IsVerified,
		"is_admin":    auth.IsAdminUser(u),
		"created_at":  u.CreatedAt,
	})
}
