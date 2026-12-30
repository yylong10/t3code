package androidbridge

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Preview transfers one signed asset over loopback.
type Preview struct {
	server  *http.Server
	address string
}

func (p *Preview) URL() string { return p.address }

func (p *Preview) Close() error { return p.server.Close() }

func (n *Node) OpenPreview(path string) (*Preview, error) {
	ref, err := url.ParseRequestURI(path)
	if err != nil || ref.RawQuery != "" {
		return nil, errors.New("expected a signed asset")
	}
	method := http.MethodGet
	switch {
	case strings.HasPrefix(ref.Path, "/api/assets/") &&
		len(strings.Split(strings.TrimPrefix(ref.Path, "/api/assets/"), "/")) == 2:
	case strings.HasPrefix(ref.Path, "/api/attachments/upload/") &&
		!strings.Contains(strings.TrimPrefix(ref.Path, "/api/attachments/upload/"), "/"):
		method = http.MethodPost
	default:
		return nil, errors.New("expected a signed asset")
	}
	upstream, err := n.endpoint(path)
	if err != nil {
		return nil, err
	}
	return serveAssetTransfer(n.http, upstream, method)
}

func serveAssetTransfer(client *http.Client, upstream, method string) (*Preview, error) {
	var nonce [24]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return nil, err
	}
	secretPath := "/" + hex.EncodeToString(nonce[:])
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	authority := listener.Addr().String()
	server := &http.Server{
		ReadHeaderTimeout: 3 * time.Second,
		WriteTimeout:      35 * time.Second,
		IdleTimeout:       5 * time.Second,
		MaxHeaderBytes:    8192,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != method || r.Host != authority || r.URL.RequestURI() != secretPath {
				http.NotFound(w, r)
				return
			}
			timeout := 30 * time.Second
			if method == http.MethodGet {
				timeout = 10 * time.Minute
			}
			ctx, cancel := context.WithTimeout(r.Context(), timeout)
			defer cancel()
			var body io.Reader
			if method == http.MethodPost {
				body = r.Body
			}
			request, err := http.NewRequestWithContext(ctx, method, upstream, body)
			if err != nil {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			if method == http.MethodPost {
				request.ContentLength = r.ContentLength
				request.Header.Set("Content-Type", r.Header.Get("Content-Type"))
			} else if value := r.Header.Get("Range"); value != "" {
				request.Header.Set("Range", value)
			}
			response, err := client.Do(request)
			if err != nil {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			defer response.Body.Close()
			if method == http.MethodPost {
				w.Header().Set("Cache-Control", "no-store")
				w.WriteHeader(response.StatusCode)
				return
			}
			kind, _, _ := mime.ParseMediaType(response.Header.Get("Content-Type"))
			download := kind == "application/pdf" || kind == "application/zip" ||
				kind == "application/x-zip-compressed" || kind == "application/octet-stream"
			if (strings.HasPrefix(kind, "video/") || download) &&
				(response.StatusCode == http.StatusOK || response.StatusCode == http.StatusPartialContent) {
				_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
				for _, name := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
					if value := response.Header.Get(name); value != "" {
						w.Header().Set(name, value)
					}
				}
				if download {
					w.Header().Set("Content-Disposition", "attachment")
				}
				w.Header().Set("Cache-Control", "no-store")
				w.Header().Set("X-Content-Type-Options", "nosniff")
				w.WriteHeader(response.StatusCode)
				_, _ = io.Copy(w, response.Body)
				return
			}
			if r.Header.Get("Range") != "" && response.StatusCode == http.StatusRequestedRangeNotSatisfiable {
				w.Header().Set("Content-Range", response.Header.Get("Content-Range"))
				w.WriteHeader(response.StatusCode)
				return
			}
			policy := response.Header.Values("Content-Security-Policy")
			validType := kind == "text/html" && len(policy) > 0
			switch kind {
			case "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/heic", "image/heif":
				validType = true
			}
			if response.StatusCode != http.StatusOK || !validType {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			data, err := io.ReadAll(io.LimitReader(response.Body, maxMessageBytes+1))
			if err != nil || len(data) > maxMessageBytes {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			// Keep the original CSP including its sandbox. Never forward credentials or cookies.
			for _, value := range policy {
				w.Header().Add("Content-Security-Policy", value)
			}
			w.Header().Set("Content-Type", response.Header.Get("Content-Type"))
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Cache-Control", "no-store")
			_, _ = w.Write(data)
		}),
	}
	go func() { _ = server.Serve(listener) }()
	return &Preview{server: server, address: "http://" + authority + secretPath}, nil
}
