package main

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestRush(t *testing.T) {
	for _, same := range []bool{false, true} {
		s := NewStore(10)
		start := make(chan struct{})
		var wg sync.WaitGroup
		for i := 1; i <= 100; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				u := i
				if same {
					u = 1
				}
				o, _, err := s.Reserve(u, 1, "key")
				if same && (err != nil || o.ID != 1) {
					t.Errorf("replay: %+v %v", o, err)
				}
				if !same && err != nil && err != ErrSoldOut {
					t.Error(err)
				}
			}()
		}
		close(start)
		wg.Wait()
		expected := 10
		if same {
			expected = 1
		}
		if len(s.orders) != expected || s.stock != 10-expected || len(s.pending) != expected {
			t.Fatal("invariant violated")
		}
		s.Drain()
		for id, o := range s.orders {
			if o.Status != "ISSUED" || s.Issue(id) {
				t.Fatalf("duplicate issue %d", id)
			}
		}
	}
}

func TestAPI(t *testing.T) {
	s := NewStore(1)
	h := routes(s)
	request := func(method, path, user, key, body string, want int) string {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("X-Demo-User", user)
		r.Header.Set("Idempotency-Key", key)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	const path = "/api/v1/orders"
	const valid = `{"event_id":1}`
	request("POST", path, "", "a", valid, 401)
	request("POST", path, "7", "", valid, 400)
	for i, v := range []string{"", valid + valid, `{"event_id":1,"user_id":8}`, `{"event_id":0}`} {
		request("POST", path, "7", fmt.Sprint(i), v, 400)
	}
	first := request("POST", path, "7", "a", valid, 201)
	if !strings.Contains(first, "PENDING") {
		t.Fatal(first)
	}
	if first != request("POST", path, "7", "a", valid, 200) {
		t.Fatal("changed order")
	}
	request("POST", path, "7", "a", `{"event_id":2}`, 409)
	request("POST", path, "8", "a", valid, 409)
	request("GET", path+"/1", "8", "", "", 404)
	s.Drain()
	if !strings.Contains(request("GET", path+"/1", "7", "", "", 200), "ISSUED") {
		t.Fatal("not issued")
	}
}
