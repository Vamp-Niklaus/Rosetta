package handlers

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"rosetta-server/internal/auth"
	"rosetta-server/internal/db"
	"rosetta-server/internal/httpx"
)

type llmConfig struct {
	URL   string
	Key   string
	Model string
}

func getLLMConfig() *llmConfig {
	if k := os.Getenv("GROQ_API_KEY"); k != "" {
		return &llmConfig{URL: "https://api.groq.com/openai/v1/chat/completions", Key: k, Model: "llama-3.3-70b-versatile"}
	}
	if k := os.Getenv("NVIDIA_API_KEY"); k != "" {
		return &llmConfig{URL: "https://integrate.api.nvidia.com/v1/chat/completions", Key: k, Model: "meta/llama-3.3-70b-instruct"}
	}
	return nil
}

func RegisterChatRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/chat/sheet-assist", auth.RequireUser(handleSheetAssist))
	mux.HandleFunc("POST /api/v1/chat", auth.RequireUser(handleChatStream))
	mux.HandleFunc("DELETE /api/v1/chat/session/{sessionId}", auth.RequireUser(handleDeleteChatSession))
}

func handleSheetAssist(w http.ResponseWriter, r *http.Request) {
	llm := getLLMConfig()
	if llm == nil {
		httpx.WriteError(w, http.StatusBadRequest, "AI assistant not configured (set GROQ_API_KEY or NVIDIA_API_KEY in .env)")
		return
	}
	var data struct {
		Message    string   `json:"message"`
		Categories []string `json:"categories"`
		Subtopics  []string `json:"subtopics"`
		Algos      []string `json:"algos"`
		Titles     []string `json:"titles"`
	}
	if err := httpx.ReadJSON(r, &data); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "Invalid JSON")
		return
	}
	algos := data.Algos
	if len(algos) > 100 {
		algos = algos[:100]
	}
	titles := data.Titles
	if len(titles) > 120 {
		titles = titles[:120]
	}

	system := strings.Join([]string{
		"You maintain a competitive-programming problem sheet.",
		`Reply ONLY with JSON: {"reply": string, "actions": Action[] }.`,
		`Action = { "op": "add"|"update"|"delete", "title": string, "newTitle"?: string, "category"?: string, "subtopic"?: string, "difficulty"?: "Easy"|"Medium"|"Hard", "platform"?: string, "practiceUrl"?: string, "articleUrl"?: string, "youtubeUrl"?: string, "algos"?: string[] }`,
		"Existing categories: " + strings.Join(data.Categories, ", "),
		"Existing subtopics: " + strings.Join(data.Subtopics, ", "),
		"Existing algorithm tags: " + strings.Join(algos, ", "),
		"Sample problems: " + strings.Join(titles, " | "),
		"Keep reply under 40 words. Return empty actions array if nothing should change.",
	}, "\n")

	payload, _ := json.Marshal(map[string]any{
		"model":           llm.Model,
		"response_format": map[string]string{"type": "json_object"},
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": data.Message},
		},
	})
	req, _ := http.NewRequest("POST", llm.URL, bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+llm.Key)
	req.Header.Set("Content-Type", "application/json")

	resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		httpx.WriteError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		httpx.WriteError(w, resp.StatusCode, fmt.Sprintf("LLM request failed (%d)", resp.StatusCode))
		return
	}

	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&parsed)
	raw := "{}"
	if len(parsed.Choices) > 0 && parsed.Choices[0].Message.Content != "" {
		raw = parsed.Choices[0].Message.Content
	}
	var out struct {
		Reply   string `json:"reply"`
		Actions []any  `json:"actions"`
	}
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		if len(raw) > 400 {
			raw = raw[:400]
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"reply": raw, "actions": []any{}})
		return
	}
	if out.Reply == "" {
		out.Reply = "Done."
	}
	if out.Actions == nil {
		out.Actions = []any{}
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

func handleChatStream(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	flusher, _ := w.(http.Flusher)
	sendEvent := func(v any) {
		b, _ := json.Marshal(v)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
		if flusher != nil {
			flusher.Flush()
		}
	}

	var b struct {
		Message   string `json:"message"`
		Context   string `json:"context"`
		SessionID string `json:"session_id"`
	}
	_ = httpx.ReadJSON(r, &b)
	if b.Context == "" {
		b.Context = "dsa"
	}

	uid := auth.GetUserID(r)
	d := db.Get()
	sid := b.SessionID
	if sid == "" {
		res, err := d.Collection("chat_sessions").InsertOne(r.Context(), bson.M{
			"user_id":    uid,
			"context":    b.Context,
			"created_at": time.Now().UTC(),
		})
		if err == nil {
			sid = res.InsertedID.(bson.ObjectID).Hex()
		}
	}
	sendEvent(map[string]string{"type": "session_id", "session_id": sid})

	if b.Message != "" {
		_, _ = d.Collection("chat_messages").InsertOne(r.Context(), bson.M{
			"session_id": sid,
			"role":       "user",
			"content":    b.Message,
			"created_at": time.Now().UTC(),
		})
	}

	llm := getLLMConfig()
	if llm == nil {
		sendEvent(map[string]string{"type": "token", "content": "AI chat requires `GROQ_API_KEY` or `NVIDIA_API_KEY` in `.env`."})
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
		return
	}

	cur, _ := d.Collection("chat_messages").Find(
		r.Context(),
		bson.M{"session_id": sid},
		options.Find().SetSort(bson.D{{Key: "created_at", Value: 1}}).SetLimit(12),
	)
	var histDocs []bson.M
	if cur != nil {
		_ = cur.All(r.Context(), &histDocs)
		cur.Close(r.Context())
	}

	totalCount, _ := d.Collection("problems").CountDocuments(r.Context(), bson.M{"user_id": uid, "deleted": bson.M{"$ne": true}})
	solvedCount, _ := d.Collection("problems").CountDocuments(r.Context(), bson.M{"user_id": uid, "status": "done", "deleted": bson.M{"$ne": true}})

	sysPrompt := fmt.Sprintf("You are a concise, expert competitive programming & DSA assistant inside Rosetta Workspace (%s Sheet). The user has %d/%d problems solved. Give crisp intuition, complexity analysis, and practical tips.", strings.ToUpper(b.Context), solvedCount, totalCount)

	msgs := []map[string]string{{"role": "system", "content": sysPrompt}}
	for _, h := range histDocs {
		msgs = append(msgs, map[string]string{"role": docStr(h, "role"), "content": docStr(h, "content")})
	}

	payload, _ := json.Marshal(map[string]any{"model": llm.Model, "stream": true, "messages": msgs})
	req, _ := http.NewRequest("POST", llm.URL, bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+llm.Key)
	req.Header.Set("Content-Type", "application/json")

	resp, err := (&http.Client{Timeout: 60 * time.Second}).Do(req)
	if err != nil || resp.StatusCode != 200 {
		code := 502
		if resp != nil {
			code = resp.StatusCode
			resp.Body.Close()
		}
		sendEvent(map[string]string{"error": fmt.Sprintf("Assistant error (%d)", code)})
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
		return
	}
	defer resp.Body.Close()

	var fullReply strings.Builder
	scanner := bufio.NewScanner(resp.Body)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		p := strings.TrimSpace(line[6:])
		if p == "[DONE]" {
			continue
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if json.Unmarshal([]byte(p), &chunk) == nil && len(chunk.Choices) > 0 {
			tok := chunk.Choices[0].Delta.Content
			if tok != "" {
				fullReply.WriteString(tok)
				sendEvent(map[string]string{"type": "token", "content": tok})
			}
		}
	}

	if fullReply.Len() > 0 {
		_, _ = d.Collection("chat_messages").InsertOne(r.Context(), bson.M{
			"session_id": sid,
			"role":       "assistant",
			"content":    fullReply.String(),
			"created_at": time.Now().UTC(),
		})
	}
	_, _ = io.WriteString(w, "data: [DONE]\n\n")
}

func handleDeleteChatSession(w http.ResponseWriter, r *http.Request) {
	sid := r.PathValue("sessionId")
	d := db.Get()
	if oid, err := bson.ObjectIDFromHex(sid); err == nil {
		_, _ = d.Collection("chat_sessions").DeleteOne(r.Context(), bson.M{"_id": oid, "user_id": auth.GetUserID(r)})
	}
	_, _ = d.Collection("chat_messages").DeleteMany(r.Context(), bson.M{"session_id": sid})
	w.WriteHeader(http.StatusNoContent)
}
