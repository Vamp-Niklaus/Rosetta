package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"time"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/httpx"
)

func RegisterTranscribeRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/transcribe", auth.RequireUser(handleTranscribe))
}

func handleTranscribe(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(15 << 20); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Audio file too large or invalid form")
		return
	}
	file, header, err := r.FormFile("audio")
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Missing audio file")
		return
	}
	defer file.Close()

	audioBytes, err := io.ReadAll(io.LimitReader(file, 15<<20))
	if err != nil || len(audioBytes) == 0 {
		httpx.WriteError(w, http.StatusBadRequest, "Empty audio upload")
		return
	}

	filename := header.Filename
	if filename == "" {
		filename = "recording.webm"
	}

	// Option 1: Custom whisper.cpp server (e.g. Whisper-Hindi2Hinglish-Swift / swift-q4.bin)
	if whisperURL := strings.TrimSpace(os.Getenv("WHISPER_URL")); whisperURL != "" {
		text, err := callMultipartTranscribe(whisperURL, "", filename, audioBytes, map[string]string{
			"response_format": "json",
			"temperature":     "0.0",
		})
		if err != nil {
			httpx.WriteError(w, http.StatusBadGateway, fmt.Sprintf("Whisper server error: %v", err))
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"text": text, "engine": "whisper.cpp"})
		return
	}

	// Option 2: Groq Whisper API (fast Hinglish transcription using existing GROQ_API_KEY)
	if groqKey := strings.TrimSpace(os.Getenv("GROQ_API_KEY")); groqKey != "" {
		text, err := callMultipartTranscribe(
			"https://api.groq.com/openai/v1/audio/transcriptions",
			groqKey,
			filename,
			audioBytes,
			map[string]string{
				"model":           "whisper-large-v3-turbo",
				"response_format": "json",
				"prompt":          "Transcribe in Hinglish using Roman/Latin script only.",
			},
		)
		if err != nil {
			httpx.WriteError(w, http.StatusBadGateway, fmt.Sprintf("Groq Whisper error: %v", err))
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"text": text, "engine": "groq-whisper"})
		return
	}

	httpx.WriteError(w, http.StatusBadRequest, "Speech-to-text backend not configured (set WHISPER_URL or GROQ_API_KEY)")
}

func callMultipartTranscribe(endpoint, bearer, filename string, audio []byte, fields map[string]string) (string, error) {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)

	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		return "", err
	}
	if _, err := fw.Write(audio); err != nil {
		return "", err
	}
	for k, v := range fields {
		if err := mw.WriteField(k, v); err != nil {
			return "", err
		}
	}
	if err := mw.Close(); err != nil {
		return "", err
	}

	req, err := http.NewRequest("POST", endpoint, &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("upstream status %d: %s", resp.StatusCode, strings.TrimSpace(string(respBytes)))
	}

	var parsed struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return strings.TrimSpace(string(respBytes)), nil
	}
	return strings.TrimSpace(parsed.Text), nil
}
