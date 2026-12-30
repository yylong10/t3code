package main

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
)

func TestBackendProxyPreservesAuthAndRebuildsForwardedHeaders(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for key, want := range map[string]string{
			"Authorization":     "Bearer test-token",
			"X-Forwarded-For":   "100.64.0.4",
			"X-Forwarded-Host":  "t3.example.ts.net",
			"X-Forwarded-Proto": "https",
			"Forwarded":         "",
		} {
			if got := r.Header.Get(key); got != want {
				t.Errorf("%s: got %q, want %q", key, got, want)
			}
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer backend.Close()
	port := backend.Listener.Addr().String()[len("127.0.0.1:"):]
	backendPort, err := strconv.Atoi(port)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, "https://t3.example.ts.net/api/test", nil)
	request.RemoteAddr = "100.64.0.4:12345"
	request.Header.Set("Authorization", "Bearer test-token")
	request.Header.Set("X-Forwarded-For", "127.0.0.1")
	request.Header.Set("X-Forwarded-Proto", "http")
	request.Header.Set("Forwarded", "for=127.0.0.1")
	response := httptest.NewRecorder()
	newBackendProxy(backendPort).ServeHTTP(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("status = %d", response.Code)
	}
}
