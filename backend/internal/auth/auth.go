package auth

import (
	"context"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"go.mongodb.org/mongo-driver/v2/bson"
	"golang.org/x/crypto/bcrypt"

	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

type ctxKey string

const (
	UserCtxKey   ctxKey = "user"
	UserIDCtxKey ctxKey = "userId"
)

type UserDoc struct {
	ID             bson.ObjectID `bson:"_id,omitempty"`
	Email          string        `bson:"email"`
	HashedPassword string        `bson:"hashed_password,omitempty"`
	IsVerified     bool          `bson:"is_verified"`
	GoogleID       string        `bson:"google_id,omitempty"`
	IsAdmin        bool          `bson:"is_admin,omitempty"`
	Role           string        `bson:"role,omitempty"`
	CreatedAt      time.Time     `bson:"created_at"`
}

func secretKey() []byte {
	s := os.Getenv("JWT_SECRET")
	if s == "" {
		s = os.Getenv("SECRET_KEY")
	}
	if s == "" {
		s = "change-me-in-production"
	}
	return []byte(s)
}

func HashPassword(password string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(password), 10)
	return string(b), err
}

func VerifyPassword(plain, hashed string) bool {
	if hashed == "" {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hashed), []byte(plain)) == nil
}

// CreateAccessToken creates a short-lived JWT (30m) meant to live in client RAM.
func CreateAccessToken(userID string) (string, error) {
	claims := jwt.MapClaims{
		"sub":  userID,
		"type": "access",
		"exp":  time.Now().Add(30 * time.Minute).Unix(),
		"iat":  time.Now().Unix(),
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return tok.SignedString(secretKey())
}

// CreateRefreshToken creates a long-lived JWT (90d) for HttpOnly cookie / native refresh.
func CreateRefreshToken(userID string) (string, error) {
	claims := jwt.MapClaims{
		"sub":  userID,
		"type": "refresh",
		"exp":  time.Now().Add(90 * 24 * time.Hour).Unix(),
		"iat":  time.Now().Unix(),
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return tok.SignedString(secretKey())
}

// DecodeToken validates a JWT and returns its claims.
func DecodeToken(tokenStr string) jwt.MapClaims {
	tok, err := jwt.Parse(tokenStr, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, jwt.ErrSignatureInvalid
		}
		return secretKey(), nil
	})
	if err != nil || !tok.Valid {
		return nil
	}
	claims, ok := tok.Claims.(jwt.MapClaims)
	if !ok {
		return nil
	}
	return claims
}

func IsAdminUser(u *UserDoc) bool {
	if u == nil {
		return false
	}
	if u.IsAdmin || u.Role == "admin" {
		return true
	}
	adminEmails := os.Getenv("ADMIN_EMAILS")
	for _, part := range strings.Split(adminEmails, ",") {
		e := strings.TrimSpace(strings.ToLower(part))
		if e != "" && e == strings.ToLower(u.Email) {
			return true
		}
	}
	return false
}

func extractBearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(h, "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func lookupUser(ctx context.Context, sub string) (*UserDoc, error) {
	oid, err := bson.ObjectIDFromHex(sub)
	if err != nil {
		return nil, err
	}
	var u UserDoc
	err = db.Get().Collection("users").FindOne(ctx, bson.M{"_id": oid}).Decode(&u)
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// RequireUser middleware authenticates the Bearer access token in RAM (no DB round-trip).
func RequireUser(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tok := extractBearer(r)
		if tok == "" {
			httpx.WriteError(w, http.StatusUnauthorized, "Not authenticated")
			return
		}
		claims := DecodeToken(tok)
		if claims == nil {
			httpx.WriteError(w, http.StatusUnauthorized, "Invalid token")
			return
		}
		typ, _ := claims["type"].(string)
		sub, _ := claims["sub"].(string)
		if typ != "access" || sub == "" {
			httpx.WriteError(w, http.StatusUnauthorized, "Invalid token")
			return
		}
		if _, err := bson.ObjectIDFromHex(sub); err != nil {
			httpx.WriteError(w, http.StatusUnauthorized, "Invalid token")
			return
		}
		ctx := context.WithValue(r.Context(), UserIDCtxKey, sub)
		next(w, r.WithContext(ctx))
	}
}

// RequireUserDoc middleware authenticates and loads the full UserDoc from MongoDB.
func RequireUserDoc(next http.HandlerFunc) http.HandlerFunc {
	return RequireUser(func(w http.ResponseWriter, r *http.Request) {
		u, err := lookupUser(r.Context(), GetUserID(r))
		if err != nil {
			httpx.WriteError(w, http.StatusUnauthorized, "User not found")
			return
		}
		ctx := context.WithValue(r.Context(), UserCtxKey, u)
		next(w, r.WithContext(ctx))
	})
}

// RequireRosettaEditor middleware authenticates and checks ADMIN_EMAILS if configured.
func RequireRosettaEditor(next http.HandlerFunc) http.HandlerFunc {
	return RequireUserDoc(func(w http.ResponseWriter, r *http.Request) {
		u := GetUser(r)
		adminEmails := strings.TrimSpace(os.Getenv("ADMIN_EMAILS"))
		if adminEmails != "" && !IsAdminUser(u) {
			httpx.WriteError(w, http.StatusForbidden, "Only workspace admins can edit public Rosetta docs")
			return
		}
		next(w, r)
	})
}

func GetUser(r *http.Request) *UserDoc {
	u, _ := r.Context().Value(UserCtxKey).(*UserDoc)
	return u
}

func GetUserID(r *http.Request) string {
	id, _ := r.Context().Value(UserIDCtxKey).(string)
	return id
}
