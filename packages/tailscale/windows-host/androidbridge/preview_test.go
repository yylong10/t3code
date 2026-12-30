package androidbridge

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPreviewKeepsSandboxAndRejectsOtherPaths(t *testing.T) {
	const policy = "sandbox allow-scripts"
	const html = "<img src='data:image/png;base64,example'>"
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/signed-asset" {
			t.Errorf("unexpected asset path: %s", r.URL.Path)
		}
		if r.Header.Get("Cookie") != "" {
			t.Error("local cookies reached origin")
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", policy)
		w.Header().Set("Set-Cookie", "never=forward")
		_, _ = io.WriteString(w, html)
	}))
	defer origin.Close()
	preview, err := serveAssetTransfer(origin.Client(), origin.URL+"/signed-asset", http.MethodGet)
	if err != nil {
		t.Fatal(err)
	}
	defer preview.Close()
	request, err := http.NewRequest(http.MethodGet, preview.URL(), nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Cookie", "local=private")
	res, err := origin.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != 200 || string(body) != html ||
		res.Header.Get("Content-Security-Policy") != policy || res.Header.Get("Set-Cookie") != "" {
		t.Fatal("preview response changed the document or its sandbox")
	}
	res, err = origin.Client().Get(preview.URL() + "/forbidden")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 404 {
		t.Fatal("unexpected preview route accepted")
	}
}

func TestAssetTransferPreservesImageBytes(t *testing.T) {
	image := []byte{0x89, 'P', 'N', 'G', 0, 0xff}
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(image)
		case http.MethodPost:
			body, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(body, image) || r.Header.Get("Content-Type") != "image/png" {
				t.Error("upload changed the image or its content type")
			}
			w.WriteHeader(http.StatusCreated)
		}
	}))
	defer origin.Close()

	download, err := serveAssetTransfer(origin.Client(), origin.URL, http.MethodGet)
	if err != nil {
		t.Fatal(err)
	}
	defer download.Close()
	response, err := origin.Client().Get(download.URL())
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(response.Body)
	response.Body.Close()
	if err != nil || response.StatusCode != http.StatusOK || !bytes.Equal(body, image) {
		t.Fatal("download changed the image")
	}

	upload, err := serveAssetTransfer(origin.Client(), origin.URL, http.MethodPost)
	if err != nil {
		t.Fatal(err)
	}
	defer upload.Close()
	response, err = origin.Client().Get(upload.URL())
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusNotFound {
		t.Fatal("upload lease accepted GET")
	}
	response, err = origin.Client().Post(upload.URL(), "image/png", bytes.NewReader(image))
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusCreated {
		t.Fatal("upload did not return the host response status")
	}
}

func TestVideoTransferSupportsSeeking(t *testing.T) {
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Range") != "bytes=2-4" {
			t.Error("video range was not forwarded")
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("Content-Range", "bytes 2-4/8")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = io.WriteString(w, "abc")
	}))
	defer origin.Close()

	preview, err := serveAssetTransfer(origin.Client(), origin.URL, http.MethodGet)
	if err != nil {
		t.Fatal(err)
	}
	defer preview.Close()
	request, err := http.NewRequest(http.MethodGet, preview.URL(), nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Range", "bytes=2-4")
	response, err := origin.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != http.StatusPartialContent ||
		response.Header.Get("Content-Range") != "bytes 2-4/8" || string(body) != "abc" {
		t.Fatalf("invalid partial response: %d, %v, %q", response.StatusCode, err, body)
	}
}
