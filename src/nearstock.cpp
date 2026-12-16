#include "nearstock.hpp"

#include <algorithm>
#include <cctype>
#include <charconv>
#include <chrono>
#include <cmath>
#include <ctime>
#include <fstream>
#include <functional>
#include <iomanip>
#include <limits>
#include <queue>
#include <sstream>
#include <stdexcept>
#include <tuple>

namespace nearstock {
namespace {

std::vector<std::string> parseCsv(const std::string& line) {
    std::vector<std::string> fields;
    std::string field;
    bool quoted = false;
    bool closed = false;
    for (std::size_t i = 0; i < line.size(); ++i) {
        const char character = line[i];
        if (quoted) {
            if (character == '"' && i + 1 < line.size() && line[i + 1] == '"') {
                field += '"';
                ++i;
            } else if (character == '"') {
                quoted = false;
                closed = true;
            } else {
                field += character;
            }
        } else if (character == ',') {
            fields.push_back(field);
            field.clear();
            closed = false;
        } else if (character == '"' && field.empty() && !closed) {
            quoted = true;
        } else if (character == '"' || closed) {
            throw std::runtime_error("Invalid CSV field");
        } else {
            field += character;
        }
    }
    if (quoted) throw std::runtime_error("Unclosed CSV field");
    fields.push_back(field);
    return fields;
}

template <class ReadRow>
void readCsv(const std::filesystem::path& file, ReadRow readRow) {
    std::ifstream input(file);
    if (!input) throw std::runtime_error("Cannot open " + file.string());
    std::string line;
    int number = 0;
    while (std::getline(input, line)) {
        ++number;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        try {
            readRow(parseCsv(line));
        } catch (const std::exception& error) {
            throw std::runtime_error(file.string() + " line " + std::to_string(number) + ": " + error.what());
        }
    }
    if (!input.eof()) throw std::runtime_error("Cannot read " + file.string());
}

std::string csvField(const std::string& value) {
    std::string escaped = "\"";
    for (char character : value) {
        if (character == '"') escaped += '"';
        escaped += character;
    }
    return escaped + '"';
}

int number(const std::string& value, int min, int max) {
    int result = 0;
    const auto [end, error] = std::from_chars(value.data(), value.data() + value.size(), result);
    if (error != std::errc{} || end != value.data() + value.size() || result < min || result > max) {
        throw std::invalid_argument("Number out of range");
    }
    return result;
}

double decimal(const std::string& value, double min, double max) {
    std::size_t pos = 0;
    const double result = std::stod(value, &pos);
    if (pos != value.size() || !std::isfinite(result) || result < min || result > max) {
        throw std::invalid_argument("Coordinate out of range");
    }
    return result;
}

std::string fieldText(std::string value, const char* label, std::size_t limit = 100) {
    const auto first = value.find_first_not_of(' ');
    if (first != std::string::npos) value = value.substr(first, value.find_last_not_of(' ') - first + 1);
    if (first == std::string::npos || value.size() > limit ||
        std::any_of(value.begin(), value.end(), [](unsigned char c) { return c < 32 || c == 127; })) {
        throw std::invalid_argument(std::string("Enter a valid ") + label + ".");
    }
    return value;
}

std::string utcFromEpoch(std::time_t time) {
    std::tm utc{};
#ifdef _WIN32
    gmtime_s(&utc, &time);
#else
    gmtime_r(&time, &utc);
#endif
    std::ostringstream out;
    out << std::put_time(&utc, "%Y-%m-%dT%H:%M:%SZ");
    return out.str();
}

std::string nowUtc() {
    return utcFromEpoch(std::chrono::system_clock::to_time_t(std::chrono::system_clock::now()));
}

constexpr int maxId = 1000000;
constexpr int maxQuantity = 1000000;
constexpr int maxPrice = 100000000;
constexpr double pi = 3.14159265358979323846;
constexpr double earthRadiusMeters = 6371000.0;

double haversineMeters(double lat1, double lng1, double lat2, double lng2) {
    const auto toRad = [](double deg) { return deg * pi / 180.0; };
    const double dLat = toRad(lat2 - lat1);
    const double dLng = toRad(lng2 - lng1);
    const double a = std::sin(dLat / 2.0) * std::sin(dLat / 2.0) +
                     std::cos(toRad(lat1)) * std::cos(toRad(lat2)) *
                     std::sin(dLng / 2.0) * std::sin(dLng / 2.0);
    return 2.0 * earthRadiusMeters * std::atan2(std::sqrt(a), std::sqrt(std::max(0.0, 1.0 - a)));
}

std::vector<std::string> splitWords(const std::string& text) {
    std::vector<std::string> words;
    std::string word;
    for (unsigned char c : text) {
        if (std::isalnum(c)) {
            word += static_cast<char>(std::tolower(c));
        } else if (!word.empty()) {
            words.push_back(std::move(word));
            word.clear();
        }
    }
    if (!word.empty()) words.push_back(std::move(word));
    return words;
}

std::vector<std::string> parseKeywords(const std::string& raw) {
    std::vector<std::string> result;
    std::unordered_set<std::string> seen;
    std::string current;
    const auto flush = [&]() {
        const auto norm = normalized(current);
        if (!norm.empty() && seen.insert(norm).second) {
            result.push_back(norm);
        }
        current.clear();
    };
    for (char c : raw) {
        if (c == '|' || c == ';') flush();
        else current += c;
    }
    flush();
    return result;
}

std::string joinKeywords(const std::vector<std::string>& keywords) {
    std::string out;
    for (std::size_t i = 0; i < keywords.size(); ++i) {
        if (i) out += '|';
        out += keywords[i];
    }
    return out;
}

bool withinEditDistanceOne(const std::string& a, const std::string& b) {
    const std::size_t m = a.size(), n = b.size();
    if (m > n + 1 || n > m + 1) return false;
    std::size_t i = 0, j = 0;
    int diffs = 0;
    while (i < m && j < n) {
        if (a[i] == b[j]) {
            ++i; ++j;
        } else {
            if (++diffs > 1) return false;
            if (m > n) ++i;
            else if (n > m) ++j;
            else { ++i; ++j; }
        }
    }
    if (i < m || j < n) ++diffs;
    return diffs <= 1;
}

} // namespace

int AVLTree::heightOf(const std::unique_ptr<Branch>& branch) {
    return branch ? branch->height : 0;
}

int AVLTree::balanceFactor(const std::unique_ptr<Branch>& branch) {
    return branch ? heightOf(branch->left) - heightOf(branch->right) : 0;
}

void AVLTree::updateHeight(Branch& branch) {
    branch.height = 1 + std::max(heightOf(branch.left), heightOf(branch.right));
}

std::unique_ptr<AVLTree::Branch> AVLTree::rotateRight(std::unique_ptr<Branch> y) {
    auto x = std::move(y->left);
    auto t2 = std::move(x->right);
    y->left = std::move(t2);
    updateHeight(*y);
    x->right = std::move(y);
    updateHeight(*x);
    return x;
}

std::unique_ptr<AVLTree::Branch> AVLTree::rotateLeft(std::unique_ptr<Branch> x) {
    auto y = std::move(x->right);
    auto t2 = std::move(y->left);
    x->right = std::move(t2);
    updateHeight(*x);
    y->left = std::move(x);
    updateHeight(*y);
    return y;
}

std::unique_ptr<AVLTree::Branch> AVLTree::insert(std::unique_ptr<Branch> branch, const Point& point) {
    if (!branch) {
        auto node = std::make_unique<Branch>();
        node->point = point;
        return node;
    }
    const bool goLeft = std::tie(point.lat, point.lng, point.id) <
                        std::tie(branch->point.lat, branch->point.lng, branch->point.id);
    if (goLeft) branch->left = insert(std::move(branch->left), point);
    else branch->right = insert(std::move(branch->right), point);

    updateHeight(*branch);
    const int balance = balanceFactor(branch);

    // Left-Left and Left-Right rotations
    if (balance > 1) {
        if (balanceFactor(branch->left) < 0) branch->left = rotateLeft(std::move(branch->left));
        return rotateRight(std::move(branch));
    }
    // Right-Right and Right-Left rotations
    if (balance < -1) {
        if (balanceFactor(branch->right) > 0) branch->right = rotateRight(std::move(branch->right));
        return rotateLeft(std::move(branch));
    }
    return branch;
}

void AVLTree::build(const std::map<int, Node>& nodes) {
    root_.reset();
    for (const auto& [id, node] : nodes) {
        if (node.selectable && node.lat && node.lng) {
            root_ = insert(std::move(root_), {id, *node.lat, *node.lng});
        }
    }
}

void AVLTree::search(const Branch* branch, double lat, double lng, int& bestId, double& bestMeters) {
    if (!branch) return;
    const double dist = haversineMeters(lat, lng, branch->point.lat, branch->point.lng);
    if (dist < bestMeters || (dist == bestMeters && branch->point.id < bestId)) {
        bestMeters = dist;
        bestId = branch->point.id;
    }
    const Branch* nearChild = lat < branch->point.lat ? branch->left.get() : branch->right.get();
    const Branch* farChild = lat < branch->point.lat ? branch->right.get() : branch->left.get();

    search(nearChild, lat, lng, bestId, bestMeters);

    // Exact spherical lower-bound distance to the splitting latitude parallel.
    const double latMeters = haversineMeters(lat, lng, branch->point.lat, lng);
    if (latMeters < bestMeters) {
        search(farChild, lat, lng, bestId, bestMeters);
    }
}

std::optional<NearestNode> AVLTree::nearest(double lat, double lng) const {
    if (!root_) return std::nullopt;
    int bestId = -1;
    double bestMeters = std::numeric_limits<double>::infinity();
    search(root_.get(), lat, lng, bestId, bestMeters);
    if (bestId < 0) return std::nullopt;
    return NearestNode{bestId, static_cast<int>(std::llround(bestMeters))};
}

std::string normalized(const std::string& value) {
    std::string key;
    bool space = false;
    for (unsigned char character : value) {
        if (std::isspace(character)) {
            space = !key.empty();
        } else {
            if (space) key += ' ';
            key += static_cast<char>(character < 128 ? std::tolower(character) : character);
            space = false;
        }
    }
    return key;
}

void Trie::insert(const std::string& key, int product) {
    Branch* branch = &root_;
    for (unsigned char character : key) {
        auto& child = branch->children[character];
        if (!child) child = std::make_unique<Branch>();
        branch = child.get();
    }
    if (std::find(branch->products.begin(), branch->products.end(), product) == branch->products.end()) {
        branch->products.push_back(product);
    }
}

void Trie::collect(const Branch& branch, std::size_t limit, std::vector<int>& result,
                   std::unordered_set<int>& seen) {
    if (result.size() >= limit) return;
    for (int id : branch.products) {
        if (result.size() >= limit) return;
        if (seen.insert(id).second) result.push_back(id);
    }
    for (const auto& entry : branch.children) {
        if (result.size() >= limit) break;
        collect(*entry.second, limit, result, seen);
    }
}

std::vector<int> Trie::prefix(const std::string& key, std::size_t limit) const {
    const Branch* branch = &root_;
    for (unsigned char character : key) {
        const auto child = branch->children.find(character);
        if (child == branch->children.end()) return {};
        branch = child->second.get();
    }
    std::vector<int> result;
    std::unordered_set<int> seen;
    collect(*branch, limit, result, seen);
    return result;
}

Market::Market(const std::filesystem::path& data, std::filesystem::path snapshot)
    : snapshot_(std::move(snapshot)) {
    if (std::filesystem::exists(data / "area.csv")) {
        readCsv(data / "area.csv", [&](const auto& fields) {
            area_ = {fieldText(fields.at(0), "area name"), number(fields.at(1), 0, maxId),
                     fieldText(fields.at(2), "map style")};
        });
    }
    readCsv(data / "nodes.csv", [&](const auto& fields) {
        const int id = number(fields.at(0), 0, maxId);
        std::optional<double> lat;
        std::optional<double> lng;
        if (fields.size() >= 8 && !fields.at(6).empty() && !fields.at(7).empty()) {
            lat = decimal(fields.at(6), -90.0, 90.0);
            lng = decimal(fields.at(7), -180.0, 180.0);
        }
        Node node{id, number(fields.at(2), 0, 800), number(fields.at(3), 0, 460),
                  fieldText(fields.at(1), "location name"), number(fields.at(4), 0, 1) == 1,
                  fields.size() > 5 ? fieldText(fields.at(5), "locality name") : std::string{},
                  lat, lng};
        if (!nodes_.emplace(id, std::move(node)).second) throw std::runtime_error("Duplicate node");
        adjacency_.try_emplace(id);
    });
    if (!nodes_.count(area_.defaultNode) || !nodes_.at(area_.defaultNode).selectable) {
        throw std::runtime_error("The dataset must designate a selectable starting point.");
    }
    spatialIndex_.build(nodes_);
    readCsv(data / "roads.csv", [&](const auto& fields) {
        const int from = number(fields.at(0), 0, maxId);
        const int to = number(fields.at(1), 0, maxId);
        Road road{from, to, number(fields.at(2), 1, 1000000), fieldText(fields.at(3), "road name")};
        adjacency_.at(from).push_back(roads_.size());
        adjacency_.at(to).push_back(roads_.size());
        roads_.push_back(std::move(road));
    });
    loadState(std::filesystem::exists(snapshot_) ? snapshot_ : data / "seed.csv");
}

void Market::indexProduct(const Product& product) {
    const auto key = normalized(product.name);
    trie_.insert(key, product.id);
    for (const auto& word : splitWords(key)) {
        if (word.size() >= 2) keywordTrie_.insert(word, product.id);
    }
    for (const auto& alias : product.keywords) {
        const auto normAlias = normalized(alias);
        if (normAlias.empty()) continue;
        keywordTrie_.insert(normAlias, product.id);
        auto& ids = aliasNames_[normAlias];
        if (std::find(ids.begin(), ids.end(), product.id) == ids.end()) {
            ids.push_back(product.id);
        }
        for (const auto& word : splitWords(normAlias)) {
            if (word.size() >= 2) keywordTrie_.insert(word, product.id);
        }
    }
}

void Market::loadState(const std::filesystem::path& file) {
    readCsv(file, [&](const auto& fields) {
        const auto& type = fields.at(0);
        if (type == "type") return;
        const int id = number(fields.at(1), 1, maxId);
        if (type == "product") {
            std::vector<std::string> keywords;
            if (fields.size() > 4 && !fields.at(4).empty()) {
                keywords = parseKeywords(fields.at(4));
            }
            Product product{id, fieldText(fields.at(2), "product name"), fieldText(fields.at(3), "category"),
                            std::move(keywords)};
            const auto key = normalized(product.name);
            if (!state_.products.emplace(id, product).second || !productNames_.emplace(key, id).second) {
                throw std::runtime_error("Duplicate product");
            }
            state_.productRegistry.append(product);
            indexProduct(product);
        } else if (type == "shop") {
            const int node = number(fields.at(2), 0, maxId);
            if (!nodes_.count(node)) throw std::runtime_error("Shop has an unknown location");
            int acceptMins = 10;
            if (fields.size() > 7 && !fields[7].empty()) {
                const int parsed = number(fields[7], 2, 10);
                if (parsed % 2 == 0) acceptMins = parsed;
            }
            Shop shop{id, node, fieldText(fields.at(3), "shop name"), fieldText(fields.at(4), "owner name"),
                      fieldText(fields.at(5), "phone number"), fieldText(fields.at(6), "category"), acceptMins};
            if (!state_.shops.emplace(id, shop).second) throw std::runtime_error("Duplicate shop");
            state_.shopRegistry.append(std::move(shop));
        } else if (type == "stock") {
            const int shop = number(fields.at(2), 1, maxId);
            const int quantity = number(fields.at(3), -1, maxQuantity);
            const int price = number(fields.at(4), 0, maxPrice);
            if (!state_.shops.count(shop) || !state_.products.count(id)) throw std::runtime_error("Unknown shop or product");
            Listing listing{id, shop, quantity < 0 ? std::nullopt : std::optional<int>(quantity),
                            price, fields.at(5)};
            if (!state_.byProduct[id].emplace(shop, std::move(listing)).second) {
                throw std::runtime_error("Duplicate inventory listing");
            }
        } else {
            throw std::runtime_error("Unknown row type");
        }
    });
}

void Market::commit(State updated) {
    auto temporary = snapshot_;
    temporary += ".tmp";
    std::ofstream out(temporary, std::ios::trunc);
    if (!out) throw std::runtime_error("Could not open the inventory snapshot for writing.");
    out << "type,id,field_1,field_2,field_3,field_4,field_5\n";
    updated.productRegistry.forEach([&](const Product& product) {
        out << "product," << product.id << ',' << csvField(product.name) << ',' << csvField(product.category);
        if (!product.keywords.empty()) out << ',' << csvField(joinKeywords(product.keywords));
        out << '\n';
    });
    updated.shopRegistry.forEach([&](const Shop& shop) {
        out << "shop," << shop.id << ',' << shop.node << ',' << csvField(shop.name) << ',' << csvField(shop.owner)
            << ',' << csvField(shop.phone) << ',' << csvField(shop.category) << ',' << shop.acceptMinutes << '\n';
    });
    for (const auto& [product, listings] : updated.byProduct) {
        for (const auto& [shop, listing] : listings) {
            out << "stock," << product << ',' << shop << ',' << listing.quantity.value_or(-1) << ','
                << listing.price << ',' << csvField(listing.updated) << '\n';
        }
    }
    out.close();
    if (!out) throw std::runtime_error("Could not write the inventory snapshot.");
    std::filesystem::rename(temporary, snapshot_);
    state_ = std::move(updated);
}

std::vector<Product> Market::suggest(const std::string& prefix, std::size_t limit) const {
    const auto q = normalized(prefix);
    std::vector<Product> results;
    if (limit == 0) return results;
    std::unordered_set<int> seen;
    const auto push = [&](int id) {
        if (results.size() >= limit) return;
        if (seen.insert(id).second) results.push_back(state_.products.at(id));
    };

    if (q.empty()) {
        for (int id : trie_.prefix("", limit)) push(id);
        return results;
    }

    // 1. Exact product name match
    if (const auto exact = productNames_.find(q); exact != productNames_.end()) {
        push(exact->second);
    }

    // 2. Prefix match on full product name (C++ Trie)
    for (int id : trie_.prefix(q, limit)) push(id);

    // 3. Exact keyword / Roman Urdu alias match
    if (const auto alias = aliasNames_.find(q); alias != aliasNames_.end()) {
        for (int id : alias->second) push(id);
    }

    // 4. Prefix match on product words & aliases (C++ Keyword Trie)
    if (results.size() < limit) {
        for (int id : keywordTrie_.prefix(q, limit * 2)) push(id);
    }

    // 5. Multi-word query token match & substring fallback
    if (results.size() < limit) {
        const auto queryWords = splitWords(q);
        for (const auto& [id, product] : state_.products) {
            if (results.size() >= limit) break;
            if (seen.count(id)) continue;
            const auto normName = normalized(product.name);
            bool matched = normName.find(q) != std::string::npos;
            if (!matched) {
                for (const auto& kw : product.keywords) {
                    if (kw.find(q) != std::string::npos) { matched = true; break; }
                }
            }
            if (!matched && queryWords.size() > 1) {
                std::string haystack = normName;
                for (const auto& kw : product.keywords) { haystack += ' '; haystack += kw; }
                matched = std::all_of(queryWords.begin(), queryWords.end(), [&](const std::string& w) {
                    return haystack.find(w) != std::string::npos;
                });
            }
            if (matched) push(id);
        }
    }

    // 6. Fuzzy 1-edit-distance fallback for minor spelling typos (length >= 4)
    if (results.size() < limit && q.size() >= 4 && q.find(' ') == std::string::npos) {
        for (const auto& [id, product] : state_.products) {
            if (results.size() >= limit) break;
            if (seen.count(id)) continue;
            bool matched = false;
            for (const auto& w : splitWords(product.name)) {
                if (withinEditDistanceOne(q, w)) { matched = true; break; }
            }
            if (!matched) {
                for (const auto& kw : product.keywords) {
                    if (withinEditDistanceOne(q, kw)) { matched = true; break; }
                    for (const auto& w : splitWords(kw)) {
                        if (withinEditDistanceOne(q, w)) { matched = true; break; }
                    }
                    if (matched) break;
                }
            }
            if (matched) push(id);
        }
    }

    return results;
}

std::vector<Listing> Market::inventory(int shop) const {
    if (!state_.shops.count(shop)) throw std::invalid_argument("Choose a registered shop.");
    std::vector<Listing> listings;
    for (const auto& [product, shops] : state_.byProduct) {
        const auto listing = shops.find(shop);
        if (listing != shops.end()) listings.push_back(listing->second);
    }
    std::sort(listings.begin(), listings.end(), [&](const Listing& left, const Listing& right) {
        return state_.products.at(left.product).name < state_.products.at(right.product).name;
    });
    return listings;
}

SearchResult Market::search(int product, int start, int radius, std::size_t limit) const {
    if (!nodes_.count(start)) throw std::invalid_argument("Choose a valid starting location.");
    const auto item = state_.products.find(product);
    if (item == state_.products.end()) throw std::invalid_argument("Choose a product from the catalog.");
    if (radius < 0) throw std::invalid_argument("The search radius cannot be negative.");
    SearchResult result{item->second, std::nullopt, {}};
    const auto listings = state_.byProduct.find(product);
    if (listings == state_.byProduct.end()) return result;

    // The heap always expands the cheapest reachable node, and stale entries are discarded.
    using DistanceToNode = std::pair<int, int>;
    std::priority_queue<DistanceToNode, std::vector<DistanceToNode>, std::greater<>> pending;
    std::unordered_map<int, int> distance{{start, 0}};
    struct Parent { int node; std::size_t road; };
    std::unordered_map<int, Parent> previous;
    pending.emplace(0, start);

    while (!pending.empty()) {
        const auto [currentDistance, node] = pending.top();
        pending.pop();
        if (currentDistance != distance.at(node)) continue;
        for (std::size_t index : adjacency_.at(node)) {
            const auto& road = roads_[index];
            const int next = node == road.from ? road.to : road.from;
            if (road.meters > radius - currentDistance) continue;
            const int nextDistance = currentDistance + road.meters;
            const auto known = distance.find(next);
            if (known != distance.end() && known->second <= nextDistance) continue;
            distance[next] = nextDistance;
            previous[next] = {node, index};
            pending.emplace(nextDistance, next);
        }
    }

    // Stable O(n log n) Merge Sort with 6-level multi-criteria tie-breaking:
    // Handles shops at the exact same location (same distance) with the same product cleanly:
    //   1. Road distance (ascending)
    //   2. In-stock availability (stocked before out-of-stock/unconfirmed)
    //   3. Lowest price (ascending)
    //   4. Higher available stock quantity (descending)
    //   5. Faster seller acceptance timer acceptMinutes (ascending)
    //   6. Freshest stock update timestamp (descending), then stable shop ID (ascending)
    struct Candidate {
        int meters;
        int inStockRank; // 0 = in stock, 1 = out of stock / unconfirmed
        int price;
        int quantity;
        int acceptMinutes;
        std::string updated;
        int shopId;
    };

    const auto comesBefore = [](const Candidate& a, const Candidate& b) {
        if (a.meters != b.meters) return a.meters < b.meters;
        if (a.inStockRank != b.inStockRank) return a.inStockRank < b.inStockRank;
        if (a.price != b.price) return a.price < b.price;
        if (a.quantity != b.quantity) return a.quantity > b.quantity;
        if (a.acceptMinutes != b.acceptMinutes) return a.acceptMinutes < b.acceptMinutes;
        if (a.updated != b.updated) return a.updated > b.updated;
        return a.shopId < b.shopId;
    };

    const auto mergeSort = [&](std::vector<Candidate>& items) {
        if (items.size() <= 1) return;
        std::vector<Candidate> buffer(items.size());
        auto sortRange = [&](auto&& self, std::size_t left, std::size_t right) -> void {
            if (right - left <= 1) return;
            const std::size_t mid = left + (right - left) / 2;
            self(self, left, mid);
            self(self, mid, right);
            std::size_t i = left, j = mid, k = left;
            while (i < mid && j < right) {
                if (!comesBefore(items[j], items[i])) buffer[k++] = items[i++];
                else buffer[k++] = items[j++];
            }
            while (i < mid) buffer[k++] = items[i++];
            while (j < right) buffer[k++] = items[j++];
            for (std::size_t idx = left; idx < right; ++idx) items[idx] = std::move(buffer[idx]);
        };
        sortRange(sortRange, 0, items.size());
    };

    std::vector<Candidate> allCandidates;
    allCandidates.reserve(listings->second.size());
    for (const auto& [shopId, listing] : listings->second) {
        const auto& shop = state_.shops.at(shopId);
        const auto reachable = distance.find(shop.node);
        if (reachable == distance.end()) continue;
        const int qty = listing.quantity.value_or(-1);
        allCandidates.push_back(Candidate{
            reachable->second,
            qty > 0 ? 0 : 1,
            listing.price,
            qty,
            shop.acceptMinutes,
            listing.updated,
            shopId,
        });
    }

    mergeSort(allCandidates);

    const auto match = [&](const Candidate& candidate) {
        const auto& shop = state_.shops.at(candidate.shopId);
        Match output{shop, listings->second.at(candidate.shopId), candidate.meters, {shop.node}, {}};
        for (int node = shop.node; node != start;) {
            const auto& parent = previous.at(node);
            const auto& road = roads_[parent.road];
            output.steps.push_back({node, road.meters, road.name});
            node = parent.node;
            output.path.push_back(node);
        }
        std::reverse(output.path.begin(), output.path.end());
        std::reverse(output.steps.begin(), output.steps.end());
        return output;
    };

    if (!allCandidates.empty()) result.nearest = match(allCandidates.front());
    for (const auto& cand : allCandidates) {
        if (cand.inStockRank != 0) continue;
        result.available.push_back(match(cand));
        if (result.available.size() >= limit) break;
    }
    return result;
}

std::optional<NearestNode> Market::nearestNode(double lat, double lng) const {
    if (!std::isfinite(lat) || lat < -90.0 || lat > 90.0 ||
        !std::isfinite(lng) || lng < -180.0 || lng > 180.0) {
        throw std::invalid_argument("Enter valid latitude and longitude coordinates.");
    }
    return spatialIndex_.nearest(lat, lng);
}

std::string hashShopPassword(const std::string& raw, const std::string& salt) {
    // Iterative FNV-1a 64-bit salted digest (portable C++17 fallback)
    uint64_t h1 = 14695981039346656037ULL;
    uint64_t h2 = 1099511628211ULL;
    const std::string input = salt + ":" + raw;
    for (int round = 0; round < 1024; ++round) {
        for (unsigned char c : input) {
            h1 ^= static_cast<uint64_t>(c + round);
            h1 *= 1099511628211ULL;
            h2 ^= static_cast<uint64_t>(c) + (h1 >> 7);
            h2 *= 14695981039346656037ULL;
        }
    }
    std::ostringstream oss;
    oss << salt << ':' << std::hex << std::setfill('0') << std::setw(16) << h1 << std::setw(16) << h2;
    return oss.str();
}

bool verifyShopPassword(const std::string& raw, const std::string& stored) {
    const auto sep = stored.find(':');
    if (sep == std::string::npos || sep == 0) return false;
    const std::string salt = stored.substr(0, sep);
    const std::string expected = hashShopPassword(raw, salt);
    if (expected.size() != stored.size()) return false;
    unsigned char diff = 0;
    for (std::size_t i = 0; i < expected.size(); ++i) diff |= static_cast<unsigned char>(expected[i] ^ stored[i]);
    return diff == 0;
}

std::string normalizePhoneDigits(const std::string& raw) {
    std::string digits;
    for (unsigned char c : raw) {
        if (std::isdigit(c)) digits.push_back(static_cast<char>(c));
    }
    if (digits.rfind("0092", 0) == 0) digits = "0" + digits.substr(4);
    else if (digits.rfind("92", 0) == 0 && digits.size() >= 11) digits = "0" + digits.substr(2);
    return digits;
}

bool Market::verifyShopAccess(int shopId, const std::string& password) const {
    const auto it = state_.shops.find(shopId);
    if (it == state_.shops.end()) return false;
    if (it->second.passwordHash.empty()) return true;
    return verifyShopPassword(password, it->second.passwordHash);
}

Shop Market::saveShop(Shop shop, const std::string& password, const std::string& authPassword) {
    shop.name = fieldText(std::move(shop.name), "shop name");
    shop.owner = fieldText(std::move(shop.owner), "owner name");
    shop.phone = fieldText(std::move(shop.phone), "phone number", 32);
    shop.category = fieldText(std::move(shop.category), "shop category");
    const std::string normName = normalized(shop.name);
    const std::string normPhone = normalizePhoneDigits(shop.phone);
    if (normPhone.size() < 7 ||
        std::any_of(shop.phone.begin(), shop.phone.end(), [](unsigned char c) {
            return !std::isdigit(c) && c != '+' && c != '-' && c != '(' && c != ')' && c != ' ';
        })) {
        throw std::invalid_argument("Enter a valid phone number.");
    }
    for (const auto& [existingId, existing] : state_.shops) {
        if (shop.id > 0 && existingId == shop.id) continue;
        if (normalized(existing.name) == normName) {
            throw std::invalid_argument("A store with this name already exists. Please choose a different shop name.");
        }
        const std::string existingPhone = normalizePhoneDigits(existing.phone);
        if (!existingPhone.empty() && existingPhone == normPhone) {
            throw std::invalid_argument("A store with this contact number already exists. Please use a different phone number.");
        }
    }
    if (!nodes_.count(shop.node) || !nodes_.at(shop.node).selectable) {
        throw std::invalid_argument("Choose a location on the neighborhood map.");
    }
    if (shop.acceptMinutes < 2 || shop.acceptMinutes > 10 || (shop.acceptMinutes % 2) != 0) {
        throw std::invalid_argument("Choose an even acceptance timer between 2 and 10 minutes.");
    }
    const bool isNew = (shop.id == 0);
    if (!isNew && !state_.shops.count(shop.id)) throw std::invalid_argument("Shop not found.");
    if (!isNew && !verifyShopAccess(shop.id, authPassword)) {
        throw std::invalid_argument("Incorrect or missing shop password. Enter the store password to manage this shop.");
    }
    if (isNew) {
        if (password.size() < 4 || password.size() > 64) {
            throw std::invalid_argument("Set a shop password between 4 and 64 characters.");
        }
        shop.id = state_.shops.empty() ? 1 : state_.shops.rbegin()->first + 1;
        shop.passwordHash = hashShopPassword(password, std::to_string(shop.id) + "ns" + std::to_string(std::time(nullptr)));
    } else {
        shop.passwordHash = state_.shops.at(shop.id).passwordHash;
        if (shop.passwordHash.empty() && !password.empty()) {
            if (password.size() < 4 || password.size() > 64) {
                throw std::invalid_argument("Set a shop password between 4 and 64 characters.");
            }
            shop.passwordHash = hashShopPassword(password, std::to_string(shop.id) + "ns" + std::to_string(std::time(nullptr)));
        }
    }
    if (shop.id > maxId) throw std::invalid_argument("The shop catalog is full.");

    State updated = state_;
    updated.shopRegistry.upsert(shop);
    updated.shops[shop.id] = shop;
    commit(std::move(updated));
    return shop;
}

Listing Market::saveListing(int shop, int product, std::string name, std::string category,
                            std::optional<int> quantity, int price) {
    if (!state_.shops.count(shop)) throw std::invalid_argument("Choose a registered shop.");
    if (quantity && (*quantity < 0 || *quantity > maxQuantity)) {
        throw std::invalid_argument("Enter a quantity between 0 and 1,000,000.");
    }
    if (price < 0 || price > maxPrice) throw std::invalid_argument("Enter a price between Rs 0 and Rs 1,000,000.");

    std::optional<Product> created;
    if (product == 0) {
        name = fieldText(std::move(name), "product name");
        const auto existing = productNames_.find(normalized(name));
        if (existing != productNames_.end()) {
            product = existing->second;
            if (state_.byProduct.count(product) && state_.byProduct.at(product).count(shop)) {
                throw std::invalid_argument("This product is already listed. Open its inventory row to edit it.");
            }
        } else {
            product = state_.products.empty() ? 1 : state_.products.rbegin()->first + 1;
            if (product > maxId) throw std::invalid_argument("The product catalog is full.");
            created = Product{product, std::move(name), fieldText(std::move(category), "product category"), {}};
        }
    } else if (!state_.products.count(product)) {
        throw std::invalid_argument("Product not found.");
    }

    State updated = state_;
    if (created) {
        updated.productRegistry.append(*created);
        updated.products.emplace(product, *created);
    }
    Listing listing{product, shop, quantity, price, quantity ? nowUtc() : ""};
    updated.byProduct[product][shop] = listing;
    commit(std::move(updated));
    if (created) {
        const auto key = normalized(created->name);
        indexProduct(*created);
        productNames_.emplace(key, product);
    }
    return listing;
}

void Market::removeShop(int shopId, const std::string& password) {
    if (!state_.shops.count(shopId)) {
        throw std::invalid_argument("This shop no longer exists.");
    }
    if (shopId <= baseMaxShopId_) {
        throw std::invalid_argument("Built-in demo stores cannot be deleted. You can delete any shop you created.");
    }
    const std::string& stored = state_.shops.at(shopId).passwordHash;
    if (!stored.empty() && !verifyShopPassword(password, stored)) {
        throw std::invalid_argument("Incorrect shop password. Only the creator can delete this shop.");
    }
    State updated = state_;
    updated.shopRegistry.removeById(shopId);
    updated.shops.erase(shopId);
    for (auto& [prodId, shopsMap] : updated.byProduct) {
        shopsMap.erase(shopId);
    }
    orderQueue_.erase(
        std::remove_if(orderQueue_.begin(), orderQueue_.end(),
                       [shopId](const PickupOrder& o) { return o.shop == shopId; }),
        orderQueue_.end());
    commit(std::move(updated));
}

void Market::removeListing(int shop, int product) {
    if (!state_.byProduct.count(product) || !state_.byProduct.at(product).count(shop)) {
        throw std::invalid_argument("This inventory listing no longer exists.");
    }
    State updated = state_;
    updated.byProduct.at(product).erase(shop);
    commit(std::move(updated));
}

int Market::expireStaleOrders() {
    const std::time_t now = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
    int expiredCount = 0;
    State updated = state_;
    const std::string stamp = utcFromEpoch(now);
    for (auto& order : orderQueue_) {
        if (order.status != "reserved" || order.expiresEpoch <= 0 || now < order.expiresEpoch) continue;
        if (updated.byProduct.count(order.product) && updated.byProduct.at(order.product).count(order.shop)) {
            Listing& target = updated.byProduct.at(order.product).at(order.shop);
            target.quantity = target.quantity.value_or(0) + order.quantity;
            target.updated = stamp;
        }
        order.status = "expired";
        ++expiredCount;
    }
    if (expiredCount > 0) {
        commit(std::move(updated));
    }
    return expiredCount;
}

PurchaseResult Market::purchaseProduct(int shop, int product, int quantity, std::string buyerName) {
    expireStaleOrders();
    if (!state_.shops.count(shop)) throw std::invalid_argument("Shop not found.");
    if (!state_.products.count(product)) throw std::invalid_argument("Product not found.");
    if (quantity < 1 || quantity > 500) throw std::invalid_argument("Enter a quantity between 1 and 500.");
    int holdMinutes = state_.shops.at(shop).acceptMinutes;
    if (holdMinutes < 2 || holdMinutes > 10 || (holdMinutes % 2) != 0) holdMinutes = 10;
    if (!state_.byProduct.count(product) || !state_.byProduct.at(product).count(shop)) {
        throw std::invalid_argument("This product is not listed at this shop.");
    }

    const auto& current = state_.byProduct.at(product).at(shop);
    if (!current.quantity.has_value() || *current.quantity <= 0) {
        throw std::invalid_argument("This item is currently out of stock at this shop.");
    }
    if (quantity > *current.quantity) {
        throw std::invalid_argument("Only " + std::to_string(*current.quantity) + " left in stock.");
    }

    const std::time_t nowEpoch = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
    const std::time_t expiresEpoch = nowEpoch + static_cast<std::time_t>(holdMinutes) * 60;
    const std::string createdStamp = utcFromEpoch(nowEpoch);
    const std::string expiresStamp = utcFromEpoch(expiresEpoch);

    State updated = state_;
    Listing& target = updated.byProduct.at(product).at(shop);
    const int remaining = *target.quantity - quantity;
    target.quantity = remaining;
    target.updated = createdStamp;
    commit(std::move(updated));

    std::string cleanBuyer;
    for (unsigned char ch : buyerName) {
        if (std::isspace(ch)) {
            if (!cleanBuyer.empty() && cleanBuyer.back() != ' ') cleanBuyer.push_back(' ');
        } else if (ch >= 32) {
            cleanBuyer.push_back(static_cast<char>(ch));
        }
    }
    if (!cleanBuyer.empty() && cleanBuyer.back() == ' ') cleanBuyer.pop_back();
    if (cleanBuyer.empty()) cleanBuyer = "Walk-in Buyer";
    if (cleanBuyer.size() > 60) cleanBuyer.resize(60);

    std::string orderCode;
    do {
        ++orderSequence_;
        orderCode = "NS-" + std::to_string(orderSequence_);
    } while (!issuedOrderCodes_.insert(orderCode).second);

    PickupOrder order{
        std::move(orderCode),
        shop,
        product,
        state_.shops.at(shop).name,
        state_.products.at(product).name,
        quantity,
        target.price,
        target.price * quantity,
        std::move(cleanBuyer),
        "reserved",
        createdStamp,
        expiresStamp,
        holdMinutes,
        expiresEpoch,
    };
    orderQueue_.push_back(order);
    if (orderQueue_.size() > 250) orderQueue_.pop_front();
    return PurchaseResult{std::move(order), remaining};
}

std::vector<PickupOrder> Market::shopOrders(int shop) const {
    if (!state_.shops.count(shop)) throw std::invalid_argument("Shop not found.");
    std::vector<PickupOrder> result;
    for (auto it = orderQueue_.rbegin(); it != orderQueue_.rend(); ++it) {
        if (it->shop == shop) result.push_back(*it);
    }
    return result;
}

std::optional<PickupOrder> Market::findOrder(const std::string& code) const {
    for (auto it = orderQueue_.rbegin(); it != orderQueue_.rend(); ++it) {
        if (it->code == code) return *it;
    }
    return std::nullopt;
}

PurchaseResult Market::updateOrderStatus(const std::string& code, const std::string& status) {
    expireStaleOrders();
    if (status != "accepted" && status != "picked_up" && status != "cancelled") {
        throw std::invalid_argument("Invalid order status.");
    }
    for (auto& order : orderQueue_) {
        if (order.code != code) continue;
        if (order.status != "reserved" && order.status != "accepted") {
            throw std::invalid_argument("This order has already been " + order.status + ".");
        }
        if (status == "accepted" && order.status != "reserved") {
            throw std::invalid_argument("This order is already accepted.");
        }
        int remaining = 0;
        if (status == "cancelled" && state_.byProduct.count(order.product) &&
            state_.byProduct.at(order.product).count(order.shop)) {
            State updated = state_;
            Listing& target = updated.byProduct.at(order.product).at(order.shop);
            remaining = target.quantity.value_or(0) + order.quantity;
            target.quantity = remaining;
            target.updated = nowUtc();
            commit(std::move(updated));
        } else if (state_.byProduct.count(order.product) &&
                   state_.byProduct.at(order.product).count(order.shop)) {
            remaining = state_.byProduct.at(order.product).at(order.shop).quantity.value_or(0);
        }
        order.status = status;
        return PurchaseResult{order, remaining};
    }
    throw std::invalid_argument("Pickup order not found.");
}

} // namespace nearstock
