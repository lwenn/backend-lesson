package main

import (
	"errors"
	"sync"
)

var (
	ErrSoldOut = errors.New("sold_out")
	ErrReuse   = errors.New("key_reused")
	ErrMissing = errors.New("not_found")
)

type Order struct {
	ID     int    `json:"id"`
	User   int    `json:"user_id"`
	Event  int    `json:"event_id"`
	Status string `json:"status"`
}
type key struct {
	user  int
	token string
}
type Store struct {
	mu       sync.Mutex
	stock    int
	orders   map[int]Order
	requests map[key]int
	pending  []int
}

func NewStore(stock int) *Store {
	return &Store{stock: stock, orders: make(map[int]Order), requests: make(map[key]int)}
}

// 本地实验用一把锁模拟一次提交。进程退出后没有持久性。
func (s *Store) Reserve(user, event int, token string) (Order, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := key{user, token}
	if id, ok := s.requests[k]; ok {
		o := s.orders[id]
		if o.Event != event {
			return Order{}, false, ErrReuse
		}
		return o, true, nil
	}
	if event != 1 {
		return Order{}, false, ErrMissing
	}
	if s.stock == 0 {
		return Order{}, false, ErrSoldOut
	}
	o := Order{len(s.orders) + 1, user, event, "PENDING"}
	s.stock--
	s.requests[k] = o.ID
	s.orders[o.ID] = o
	s.pending = append(s.pending, o.ID)
	return o, false, nil
}

func (s *Store) Get(user, id int) (Order, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	o, ok := s.orders[id]
	if !ok || o.User != user {
		return Order{}, ErrMissing
	}
	return o, nil
}

// 只在状态首次改变时返回 true。真实业务还需把出票凭据与状态一起持久化。
func (s *Store) Issue(id int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	o, ok := s.orders[id]
	if !ok || o.Status != "PENDING" {
		return false
	}
	o.Status = "ISSUED"
	s.orders[id] = o
	return true
}

func (s *Store) Drain() {
	s.mu.Lock()
	batch := s.pending
	s.pending = nil
	s.mu.Unlock()
	for _, id := range batch {
		s.Issue(id)
	}
}
