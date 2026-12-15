package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type Booking interface {
	Reserve(user, event int, token string) (Order, bool, error)
	Get(user, id int) (Order, error)
}

func respond(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Print(err)
	}
}
func fail(w http.ResponseWriter, status int, code string) {
	respond(w, status, map[string]string{"code": code})
}
func routes(b Booking) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, map[string]string{"status": "ok"}) })
	// 仅限回环地址教学使用。生产环境必须从已验证凭据提取身份。
	user := func(r *http.Request) int {
		n, err := strconv.Atoi(r.Header.Get("X-Demo-User"))
		if err != nil {
			return 0
		}
		return n
	}
	mux.HandleFunc("POST /api/v1/orders", func(w http.ResponseWriter, r *http.Request) {
		uid := user(r)
		if uid < 1 {
			fail(w, 401, "demo_user_required")
			return
		}
		k := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
		if k == "" || len(k) > 64 {
			fail(w, 400, "invalid_key")
			return
		}
		var in struct {
			Event int `json:"event_id"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF || in.Event < 1 {
			fail(w, 400, "invalid_input")
			return
		}
		order, replay, err := b.Reserve(uid, in.Event, k)
		switch {
		case errors.Is(err, ErrMissing):
			fail(w, 404, "not_found")
		case errors.Is(err, ErrReuse), errors.Is(err, ErrSoldOut):
			fail(w, 409, err.Error())
		case err != nil:
			fail(w, 500, "internal_error")
		default:
			status := http.StatusCreated
			if replay {
				status = http.StatusOK
			}
			w.Header().Set("Location", "/api/v1/orders/"+strconv.Itoa(order.ID))
			respond(w, status, order)
		}
	})
	mux.HandleFunc("GET /api/v1/orders/{id}", func(w http.ResponseWriter, r *http.Request) {
		uid := user(r)
		if uid < 1 {
			fail(w, 401, "demo_user_required")
			return
		}
		id, err := strconv.Atoi(r.PathValue("id"))
		if err != nil || id < 1 {
			fail(w, 400, "invalid_id")
			return
		}
		order, err := b.Get(uid, id)
		if errors.Is(err, ErrMissing) {
			fail(w, 404, "not_found")
			return
		}
		if err != nil {
			fail(w, 500, "internal_error")
			return
		}
		respond(w, 200, order)
	})
	return mux
}

func main() {
	store := NewStore(10)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := http.Server{Addr: "127.0.0.1:8080", Handler: routes(store), ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	go func() {
		log.Println("listening on", srv.Addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			store.Drain()
		case <-ctx.Done():
			drain, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			if err := srv.Shutdown(drain); err != nil {
				log.Print(err)
			}
			store.Drain()
			return
		}
	}
}
