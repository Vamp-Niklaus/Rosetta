package main

import (
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/joho/godotenv"

	"rosetta-server/internal/db"
	"rosetta-server/internal/handlers"
	"rosetta-server/internal/httpx"
)

func main() {
	_ = godotenv.Load(".env", "../.env")

	if err := db.Connect(); err != nil {
		log.Fatalf("Mongo connection failed: %v", err)
	}

	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "db": db.Get() != nil, "engine": "go"})
	})

	handlers.RegisterAuthRoutes(mux)
	handlers.RegisterRosettaRoutes(mux)
	handlers.RegisterProblemRoutes(mux)
	handlers.RegisterSectionRoutes(mux)
	handlers.RegisterFileRoutes(mux)
	handlers.RegisterVaultRoutes(mux)
	handlers.RegisterJournalRoutes(mux)
	handlers.RegisterEventRoutes(mux)
	handlers.RegisterSettingsRoutes(mux)
	handlers.RegisterChatRoutes(mux)
	handlers.RegisterTranscribeRoutes(mux)

	uploadDir := handlers.UploadRoot()
	mux.Handle("/uploads/", http.StripPrefix("/uploads/", http.FileServer(http.Dir(uploadDir))))

	distDir := findDistDir()
	if distDir != "" {
		fs := http.FileServer(http.Dir(distDir))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/uploads/") {
				http.NotFound(w, r)
				return
			}
			clean := filepath.Clean(r.URL.Path)
			target := filepath.Join(distDir, clean)
			if info, err := os.Stat(target); err == nil && !info.IsDir() {
				fs.ServeHTTP(w, r)
				return
			}
			http.ServeFile(w, r, filepath.Join(distDir, "index.html"))
		})
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}

	handler := httpx.CORSMiddleware(httpx.GzipMiddleware(mux))
	log.Printf("Rosetta Go Server listening on :%s", port)
	if err := http.ListenAndServe(":"+port, handler); err != nil {
		log.Fatal(err)
	}
}

func findDistDir() string {
	for _, p := range []string{"dist", "../dist"} {
		if info, err := os.Stat(p); err == nil && info.IsDir() {
			return p
		}
	}
	return ""
}
