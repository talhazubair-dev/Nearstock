#pragma once

#include <ctime>
#include <deque>
#include <filesystem>
#include <map>
#include <memory>
#include <optional>
#include <unordered_map>
#include <unordered_set>
#include <string>
#include <vector>

namespace nearstock {

struct Node {
    int id, x, y;
    std::string name;
    bool selectable;
    std::string area;
    std::optional<double> lat;
    std::optional<double> lng;
};
struct Area { std::string name = "Gulshan Colony"; int defaultNode = 0; std::string mapStyle = "colony"; };
struct Road { int from, to, meters; std::string name; };
struct Product {
    int id;
    std::string name, category;
    std::vector<std::string> keywords;
};
struct Shop { int id, node; std::string name, owner, phone, category; int acceptMinutes = 10; std::string passwordHash; };
struct Listing { int product, shop; std::optional<int> quantity; int price; std::string updated; };
struct RouteStep { int to, meters; std::string road; };

struct Match {
    Shop shop;
    Listing listing;
    int distance;
    std::vector<int> path;
    std::vector<RouteStep> steps;
};

struct SearchResult {
    Product product;
    std::optional<Match> nearest;
    std::vector<Match> available;
};

struct PickupOrder {
    std::string code;
    int shop = 0;
    int product = 0;
    std::string shopName;
    std::string productName;
    int quantity = 0;
    int unitPrice = 0;
    int totalPrice = 0;
    std::string buyerName;
    std::string status; // "reserved" | "accepted" | "picked_up" | "cancelled" | "expired"
    std::string createdAt;
    std::string expiresAt;
    int holdMinutes = 10;
    std::time_t expiresEpoch = 0;
};

struct PurchaseResult {
    PickupOrder order;
    int remainingQuantity = 0;
};

struct NearestNode {
    int id;
    int meters;
};

class AVLTree {
public:
    void build(const std::map<int, Node>& nodes);
    bool empty() const { return !root_; }
    std::optional<NearestNode> nearest(double lat, double lng) const;

private:
    struct Point {
        int id;
        double lat;
        double lng;
    };

    struct Branch {
        Point point;
        int height = 1;
        std::unique_ptr<Branch> left;
        std::unique_ptr<Branch> right;
    };

    static int heightOf(const std::unique_ptr<Branch>& branch);
    static int balanceFactor(const std::unique_ptr<Branch>& branch);
    static void updateHeight(Branch& branch);
    static std::unique_ptr<Branch> rotateRight(std::unique_ptr<Branch> y);
    static std::unique_ptr<Branch> rotateLeft(std::unique_ptr<Branch> x);
    static std::unique_ptr<Branch> insert(std::unique_ptr<Branch> branch, const Point& point);
    static void search(const Branch* branch, double lat, double lng,
                       int& bestId, double& bestMeters);

    std::unique_ptr<Branch> root_;
};

class Trie {
public:
    void insert(const std::string& key, int product);
    std::vector<int> prefix(const std::string& key, std::size_t limit) const;

private:
    struct Branch {
        std::map<unsigned char, std::unique_ptr<Branch>> children;
        std::vector<int> products;
    };

    static void collect(const Branch& branch, std::size_t limit, std::vector<int>& result,
                        std::unordered_set<int>& seen);
    Branch root_;
};

template <typename T>
class LinkedList {
public:
    struct ListNode {
        T data;
        std::unique_ptr<ListNode> next;
    };

    LinkedList() = default;
    LinkedList(const LinkedList& other) {
        for (const ListNode* cur = other.head_.get(); cur; cur = cur->next.get()) {
            append(cur->data);
        }
    }
    LinkedList& operator=(const LinkedList& other) {
        if (this == &other) return *this;
        clear();
        for (const ListNode* cur = other.head_.get(); cur; cur = cur->next.get()) {
            append(cur->data);
        }
        return *this;
    }
    LinkedList(LinkedList&&) noexcept = default;
    LinkedList& operator=(LinkedList&&) noexcept = default;

    void clear() {
        head_.reset();
        tail_ = nullptr;
        size_ = 0;
    }

    bool empty() const { return size_ == 0; }
    std::size_t size() const { return size_; }

    void append(T value) {
        auto node = std::make_unique<ListNode>(ListNode{std::move(value), nullptr});
        ListNode* raw = node.get();
        if (!head_) {
            head_ = std::move(node);
            tail_ = raw;
        } else {
            tail_->next = std::move(node);
            tail_ = raw;
        }
        ++size_;
    }

    T* findById(int id) {
        for (ListNode* cur = head_.get(); cur; cur = cur->next.get()) {
            if (cur->data.id == id) return &cur->data;
        }
        return nullptr;
    }

    const T* findById(int id) const {
        for (const ListNode* cur = head_.get(); cur; cur = cur->next.get()) {
            if (cur->data.id == id) return &cur->data;
        }
        return nullptr;
    }

    void upsert(const T& value) {
        if (T* existing = findById(value.id)) {
            *existing = value;
        } else {
            append(value);
        }
    }

    bool removeById(int id) {
        ListNode* prev = nullptr;
        ListNode* cur = head_.get();
        while (cur) {
            if (cur->data.id == id) {
                if (!prev) {
                    head_ = std::move(cur->next);
                    if (!head_) tail_ = nullptr;
                } else {
                    if (tail_ == cur) tail_ = prev;
                    prev->next = std::move(cur->next);
                }
                --size_;
                return true;
            }
            prev = cur;
            cur = cur->next.get();
        }
        return false;
    }

    template <typename Fn>
    void forEach(Fn&& fn) const {
        for (const ListNode* cur = head_.get(); cur; cur = cur->next.get()) {
            fn(cur->data);
        }
    }

private:
    std::unique_ptr<ListNode> head_;
    ListNode* tail_ = nullptr;
    std::size_t size_ = 0;
};

// Callers synchronize access to an instance when serving concurrent requests.
class Market {
public:
    Market(const std::filesystem::path& data, std::filesystem::path snapshot);

    const Area& area() const { return area_; }
    const std::map<int, Node>& nodes() const { return nodes_; }
    const std::vector<Road>& roads() const { return roads_; }
    const std::map<int, Product>& products() const { return state_.products; }
    const std::map<int, Shop>& shops() const { return state_.shops; }
    const LinkedList<Product>& productRegistry() const { return state_.productRegistry; }
    const LinkedList<Shop>& shopRegistry() const { return state_.shopRegistry; }
    std::vector<Product> suggest(const std::string& prefix, std::size_t limit = 8) const;
    std::vector<Listing> inventory(int shop) const;

    SearchResult search(int product, int start, int radius, std::size_t limit = 6) const;
    std::optional<NearestNode> nearestNode(double lat, double lng) const;
    Shop saveShop(Shop shop, const std::string& password = "", const std::string& authPassword = "");
    bool verifyShopAccess(int shopId, const std::string& password) const;
    void removeShop(int shopId, const std::string& password = "");
    int baseMaxShopId() const { return baseMaxShopId_; }
    Listing saveListing(int shop, int product, std::string name, std::string category,
                        std::optional<int> quantity, int price);
    void removeListing(int shop, int product);
    int expireStaleOrders();
    PurchaseResult purchaseProduct(int shop, int product, int quantity, std::string buyerName);
    std::vector<PickupOrder> shopOrders(int shop) const;
    std::optional<PickupOrder> findOrder(const std::string& code) const;
    PurchaseResult updateOrderStatus(const std::string& code, const std::string& status);

private:
    struct State {
        LinkedList<Product> productRegistry;
        LinkedList<Shop> shopRegistry;
        std::map<int, Product> products;
        std::map<int, Shop> shops;
        std::unordered_map<int, std::unordered_map<int, Listing>> byProduct;
    };

    void loadState(const std::filesystem::path& file);
    void indexProduct(const Product& product);
    void commit(State updated);

    std::filesystem::path snapshot_;
    Area area_;
    std::map<int, Node> nodes_;
    std::vector<Road> roads_;
    std::unordered_map<int, std::vector<std::size_t>> adjacency_;
    State state_;
    Trie trie_;
    Trie keywordTrie_;
    AVLTree spatialIndex_;
    std::unordered_map<std::string, int> productNames_;
    std::unordered_map<std::string, std::vector<int>> aliasNames_;
    std::deque<PickupOrder> orderQueue_;
    std::unordered_set<std::string> issuedOrderCodes_;
    long long orderSequence_ = 1000;
    int baseMaxShopId_ = 102;
};

std::string normalized(const std::string& value);

} // namespace nearstock
