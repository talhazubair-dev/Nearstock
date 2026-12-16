#include "nearstock.hpp"
#include "../third_party/httplib.h"
#include "../third_party/json.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <filesystem>
#include <iostream>
#include <mutex>
#include <stdexcept>

#ifdef _WIN32
#include <shellapi.h>
#endif

namespace {
using json = nlohmann::json;
using namespace nearstock;

json toJson(const Product& item) {
    return {{"id", item.id}, {"name", item.name}, {"category", item.category}, {"keywords", item.keywords}};
}

json toJson(const Shop& shop, bool includeOwner = false, int baseMaxShopId = 102) {
    json result = {{"id", shop.id}, {"node", shop.node}, {"name", shop.name},
                   {"phone", shop.phone}, {"category", shop.category},
                   {"acceptMinutes", shop.acceptMinutes},
                   {"custom", shop.id > baseMaxShopId},
                   {"hasPassword", !shop.passwordHash.empty()}};
    if (includeOwner) result["owner"] = shop.owner;
    return result;
}

json toJson(const Listing& listing) {
    return {{"product", listing.product}, {"shop", listing.shop}, {"price", listing.price},
            {"quantity", listing.quantity ? json(*listing.quantity) : json(nullptr)},
            {"updated", listing.updated.empty() ? json(nullptr) : json(listing.updated)}};
}

json toJson(const Match& match) {
    json steps = json::array();
    for (const auto& step : match.steps) {
        steps.push_back({{"to", step.to}, {"meters", step.meters}, {"road", step.road}});
    }
    return {{"shop", toJson(match.shop)}, {"listing", toJson(match.listing)},
            {"distance", match.distance}, {"path", match.path}, {"steps", steps}};
}

json toJson(const PickupOrder& order) {
    return {{"code", order.code}, {"shop", order.shop}, {"product", order.product},
            {"shopName", order.shopName}, {"productName", order.productName},
            {"quantity", order.quantity}, {"unitPrice", order.unitPrice},
            {"totalPrice", order.totalPrice}, {"buyerName", order.buyerName},
            {"status", order.status}, {"createdAt", order.createdAt},
            {"expiresAt", order.expiresAt}, {"holdMinutes", order.holdMinutes}};
}

int readInt(const std::string& input, const char* field, int min, int max) {
    int result = 0;
    const auto [end, error] = std::from_chars(input.data(), input.data() + input.size(), result);
    if (error != std::errc{} || end != input.data() + input.size() || result < min || result > max) {
        throw std::invalid_argument(std::string("Enter a valid ") + field + ".");
    }
    return result;
}

int queryInt(const httplib::Request& req, const char* key, const char* field, int min, int max) {
    return readInt(req.get_param_value(key), field, min, max);
}

double queryDouble(const httplib::Request& req, const char* key, const char* field, double min, double max) {
    const auto input = req.get_param_value(key);
    if (input.empty()) throw std::invalid_argument(std::string("Enter a valid ") + field + ".");
    std::size_t pos = 0;
    double result = 0.0;
    try {
        result = std::stod(input, &pos);
    } catch (...) {
        throw std::invalid_argument(std::string("Enter a valid ") + field + ".");
    }
    if (pos != input.size() || !std::isfinite(result) || result < min || result > max) {
        throw std::invalid_argument(std::string("Enter a valid ") + field + ".");
    }
    return result;
}

int bodyInt(const json& element, const char* field, int min, int max) {
    if (!element.is_number_integer()) throw std::invalid_argument(std::string("Enter a valid ") + field + ".");
    return readInt(element.dump(), field, min, max);
}

json body(const httplib::Request& req) {
    if (req.get_header_value("Content-Type").find("application/json") != 0) {
        throw std::invalid_argument("Send a JSON request body.");
    }
    return json::parse(req.body);
}

void respond(httplib::Response& res, const json& value, int status = 200) {
    res.status = status;
    res.set_header("Cache-Control", "no-store");
    res.set_content(value.dump(), "application/json; charset=utf-8");
}

} // namespace

int main(int argc, char* argv[]) {
    try {
#ifdef _WIN32
        const bool portable = argc == 1;
        if (portable) {
            std::wstring executable(32768, L'\0');
            const auto size = GetModuleFileNameW(nullptr, executable.data(), static_cast<DWORD>(executable.size()));
            if (size == 0 || size >= executable.size()) {
                throw std::runtime_error("Could not find the NearStock executable folder.");
            }
            executable.resize(size);
            std::filesystem::current_path(std::filesystem::path(executable).parent_path());
        }
#else
        constexpr bool portable = false;
#endif
        const std::string host = argc > 1 ? argv[1] : "127.0.0.1";
        int port = argc > 2 ? readInt(argv[2], "port", 1, 65535) : 3000;
        const std::filesystem::path data = argc > 4 ? argv[4] : "data/lahore";
        const std::filesystem::path snapshot = argc > 3 ? std::filesystem::path(argv[3]) : data / "state.csv";
        Market market(data, snapshot);
        std::mutex mutex;
        httplib::Server server;
        server.new_task_queue = [] { return new httplib::ThreadPool(8); };
        server.set_payload_max_length(16 * 1024);
        server.set_default_headers({{"X-Content-Type-Options", "nosniff"}});
        server.set_file_extension_and_mimetype_mapping("woff2", "font/woff2");
        server.set_file_extension_and_mimetype_mapping("webp", "image/webp");
        server.set_file_extension_and_mimetype_mapping("zip", "application/zip");
        if (!server.set_mount_point("/", "web")) throw std::runtime_error("Run NearStock from its project folder.");

        const auto handler = [&](auto action) {
            return [&, action](const httplib::Request& req, httplib::Response& res) {
                const std::lock_guard<std::mutex> lock(mutex);
                try {
                    respond(res, action(req));
                } catch (const std::invalid_argument& error) {
                    respond(res, {{"error", error.what()}}, 400);
                } catch (const nlohmann::json::exception&) {
                    respond(res, {{"error", "Check the requested fields and try again."}}, 400);
                } catch (const std::exception& error) {
                    std::cerr << error.what() << '\n';
                    respond(res, {{"error", "NearStock could not complete this request. Try again."}}, 500);
                }
            };
        };

        server.Get("/api/bootstrap", handler([&](const auto&) {
            json nodes = json::array(), roads = json::array(), shops = json::array(), products = json::array();
            for (const auto& [id, node] : market.nodes()) {
                json entry{{"id", id}, {"name", node.name}, {"x", node.x}, {"y", node.y},
                           {"selectable", node.selectable}, {"area", node.area}};
                if (node.lat && node.lng) {
                    entry["lat"] = *node.lat;
                    entry["lng"] = *node.lng;
                }
                nodes.push_back(std::move(entry));
            }
            for (const auto& road : market.roads()) {
                roads.push_back({{"from", road.from}, {"to", road.to}, {"meters", road.meters}, {"name", road.name}});
            }
            for (const auto& [id, shop] : market.shops()) shops.push_back(toJson(shop));
            for (const auto& [id, item] : market.products()) products.push_back(toJson(item));
            const auto& area = market.area();
            return json{{"neighborhood", area.name}, {"defaultNode", area.defaultNode}, {"mapStyle", area.mapStyle},
                        {"nodes", nodes}, {"roads", roads}, {"shops", shops}, {"products", products}};
        }));

        server.Get("/api/nearest-node", handler([&](const auto& req) {
            const double lat = queryDouble(req, "lat", "latitude", -90.0, 90.0);
            const double lng = queryDouble(req, "lng", "longitude", -180.0, 180.0);
            const auto found = market.nearestNode(lat, lng);
            if (!found) throw std::invalid_argument("This dataset does not include GPS coordinates.");
            const auto& node = market.nodes().at(found->id);
            return json{{"node", {{"id", node.id}, {"name", node.name}, {"area", node.area},
                                  {"lat", *node.lat}, {"lng", *node.lng}}},
                        {"meters", found->meters}};
        }));

        server.Get("/api/suggestions", handler([&](const auto& req) {
            const auto prefix = req.get_param_value("q");
            if (prefix.size() > 100) throw std::invalid_argument("Search terms can be up to 100 bytes.");
            json result = json::array();
            for (const auto& item : market.suggest(prefix)) result.push_back(toJson(item));
            return result;
        }));

        server.Get("/api/search", handler([&](const auto& req) {
            market.expireStaleOrders();
            const int productId = queryInt(req, "product", "product", 1, 1000000);
            const int startNode = queryInt(req, "node", "starting location", 0, 1000000);
            const int radius = queryInt(req, "radius", "search radius", 0, 50000);
            const std::size_t limit = req.has_param("limit")
                ? static_cast<std::size_t>(queryInt(req, "limit", "limit", 1, 20))
                : 6;

            const bool hasCustom = req.has_param("lat") && req.has_param("lng");
            const double customLat = hasCustom ? queryDouble(req, "lat", "latitude", -90.0, 90.0) : 0.0;
            const double customLng = hasCustom ? queryDouble(req, "lng", "longitude", -180.0, 180.0) : 0.0;
            bool outsideCoverage = false;
            int searchRadius = radius;
            if (hasCustom) {
                if (const auto snap = market.nearestNode(customLat, customLng)) {
                    outsideCoverage = snap->meters > 25000;
                }
                searchRadius = outsideCoverage ? 0 : std::min(50000, radius + 3000);
            }

            const auto result = market.search(productId, startNode, searchRadius, hasCustom ? 20 : limit);
            auto haversine = [](double lat1, double lng1, double lat2, double lng2) -> int {
                constexpr double kPi = 3.14159265358979323846;
                const double dLat = (lat2 - lat1) * kPi / 180.0;
                const double dLng = (lng2 - lng1) * kPi / 180.0;
                const double a = std::sin(dLat / 2.0) * std::sin(dLat / 2.0)
                    + std::cos(lat1 * kPi / 180.0) * std::cos(lat2 * kPi / 180.0)
                    * std::sin(dLng / 2.0) * std::sin(dLng / 2.0);
                return static_cast<int>(std::llround(2.0 * 6371000.0 * std::atan2(std::sqrt(a), std::sqrt(std::max(0.0, 1.0 - a)))));
            };

            auto checkAndAdjust = [&](const Match& m) -> std::optional<json> {
                json item = toJson(m);
                if (hasCustom) {
                    if (outsideCoverage) return std::nullopt;
                    const auto it = market.nodes().find(m.shop.node);
                    if (it == market.nodes().end() || !it->second.lat || !it->second.lng) return std::nullopt;
                    const int hav = haversine(customLat, customLng, *it->second.lat, *it->second.lng);
                    if (hav > radius) return std::nullopt;
                    item["distance"] = hav;
                }
                return item;
            };

            json available = json::array();
            for (const auto& match : result.available) {
                if (auto kept = checkAndAdjust(match)) {
                    available.push_back(std::move(*kept));
                    if (available.size() >= limit) break;
                }
            }
            json nearest = json(nullptr);
            if (result.nearest) {
                if (auto kept = checkAndAdjust(*result.nearest)) nearest = std::move(*kept);
            }
            if (nearest.is_null() && !available.empty()) nearest = available.front();

            return json{{"product", toJson(result.product)}, {"available", available},
                        {"nearest", nearest}, {"outsideCoverage", outsideCoverage}};
        }));

        server.Get("/api/inventory", handler([&](const auto& req) {
            market.expireStaleOrders();
            const int id = queryInt(req, "shop", "shop", 1, 1000000);
            if (!market.verifyShopAccess(id, req.get_header_value("X-Shop-Password"))) {
                throw std::invalid_argument("Incorrect or missing shop password. Enter the store password to manage this shop.");
            }
            json rows = json::array();
            for (const auto& listing : market.inventory(id)) {
                rows.push_back({{"product", toJson(market.products().at(listing.product))},
                                {"listing", toJson(listing)}});
            }
            return json{{"shop", toJson(market.shops().at(id), true)}, {"rows", rows}};
        }));

        server.Post("/api/shop-auth", handler([&](const auto& req) {
            const auto data = body(req);
            const int id = data.contains("shop")
                ? bodyInt(data.at("shop"), "shop", 1, 1000000)
                : bodyInt(data.at("id"), "shop", 1, 1000000);
            if (!market.shops().count(id)) throw std::invalid_argument("This shop no longer exists.");
            if (!market.verifyShopAccess(id, data.value("password", ""))) {
                throw std::invalid_argument("Incorrect shop password. Please try again.");
            }
            return json{{"verified", true}};
        }));

        server.Post("/api/shop", handler([&](const auto& req) {
            const auto data = body(req);
            const int acceptMinutes = data.contains("acceptMinutes") && !data.at("acceptMinutes").is_null()
                ? bodyInt(data.at("acceptMinutes"), "acceptance timer", 2, 10) : 10;
            Shop shop{bodyInt(data.at("id"), "shop", 0, 1000000),
                      bodyInt(data.at("node"), "location", 0, 1000000), data.at("name").template get<std::string>(),
                      data.at("owner").template get<std::string>(), data.at("phone").template get<std::string>(),
                      data.at("category").template get<std::string>(), acceptMinutes};
            return toJson(market.saveShop(std::move(shop), data.value("password", ""), req.get_header_value("X-Shop-Password")), true);
        }));

        server.Post("/api/inventory", handler([&](const auto& req) {
            const auto data = body(req);
            const int shopId = bodyInt(data.at("shop"), "shop", 1, 1000000);
            if (!market.verifyShopAccess(shopId, req.get_header_value("X-Shop-Password"))) {
                throw std::invalid_argument("Incorrect or missing shop password. Enter the store password to manage this shop.");
            }
            std::optional<int> quantity;
            if (!data.at("quantity").is_null()) quantity = bodyInt(data.at("quantity"), "quantity", 0, 1000000);
            return toJson(market.saveListing(shopId,
                bodyInt(data.at("product"), "product", 0, 1000000), data.value("name", ""),
                data.value("category", ""), quantity, bodyInt(data.at("price"), "price", 0, 100000000)));
        }));

        server.Delete("/api/shop", handler([&](const auto& req) {
            const auto data = body(req);
            const int shopId = data.contains("id")
                ? bodyInt(data.at("id"), "shop", 1, 1000000)
                : bodyInt(data.at("shop"), "shop", 1, 1000000);
            market.removeShop(shopId, data.value("password", ""));
            return json{{"removed", true}, {"id", shopId}};
        }));

        server.Delete("/api/inventory", handler([&](const auto& req) {
            const auto data = body(req);
            const int shopId = bodyInt(data.at("shop"), "shop", 1, 1000000);
            if (!market.verifyShopAccess(shopId, req.get_header_value("X-Shop-Password"))) {
                throw std::invalid_argument("Incorrect or missing shop password. Enter the store password to manage this shop.");
            }
            market.removeListing(shopId,
                                 bodyInt(data.at("product"), "product", 1, 1000000));
            return json{{"removed", true}};
        }));

        server.Post("/api/purchase", handler([&](const auto& req) {
            const auto data = body(req);
            const auto res = market.purchaseProduct(
                bodyInt(data.at("shop"), "shop", 1, 1000000),
                bodyInt(data.at("product"), "product", 1, 1000000),
                bodyInt(data.at("quantity"), "quantity", 1, 500),
                data.value("buyerName", ""));
            return json{{"order", toJson(res.order)}, {"remainingQuantity", res.remainingQuantity}};
        }));

        server.Get("/api/orders", handler([&](const auto& req) {
            market.expireStaleOrders();
            const int id = queryInt(req, "shop", "shop", 1, 1000000);
            json list = json::array();
            for (const auto& order : market.shopOrders(id)) list.push_back(toJson(order));
            return json{{"orders", list}};
        }));

        server.Get("/api/order", handler([&](const auto& req) {
            market.expireStaleOrders();
            if (req.has_param("codes")) {
                const auto raw = req.get_param_value("codes");
                json list = json::array();
                std::size_t pos = 0;
                while (pos < raw.size()) {
                    const auto comma = raw.find(',', pos);
                    const auto code = raw.substr(pos, comma == std::string::npos ? std::string::npos : comma - pos);
                    if (!code.empty()) {
                        if (const auto found = market.findOrder(code)) list.push_back(toJson(*found));
                    }
                    if (comma == std::string::npos) break;
                    pos = comma + 1;
                }
                return json{{"orders", list}};
            }
            const auto code = req.get_param_value("code");
            if (code.empty()) throw std::invalid_argument("Enter a pickup code.");
            const auto found = market.findOrder(code);
            if (!found) throw std::invalid_argument("Pickup order not found.");
            return json{{"order", toJson(*found)}};
        }));

        server.Post("/api/order-status", handler([&](const auto& req) {
            const auto data = body(req);
            const auto res = market.updateOrderStatus(
                data.at("code").template get<std::string>(),
                data.at("status").template get<std::string>());
            return json{{"order", toJson(res.order)}, {"remainingQuantity", res.remainingQuantity}};
        }));

        // Native offline C++17 AI Concierge endpoint (grounded directly in Trie + Dijkstra + MergeSort + FIFO Queue)
        server.Post("/api/chat", handler([&](const auto& req) {
            market.expireStaleOrders();
            const auto data = body(req);
            const std::string msg = data.value("message", "");
            const auto ctx = data.contains("context") && data.at("context").is_object()
                ? data.at("context") : json::object();
            const int startNode = ctx.contains("startNode") && ctx.at("startNode").is_number_integer()
                ? ctx.at("startNode").template get<int>() : market.area().defaultNode;

            // Check if user entered a pickup code like NS-1001
            std::string upper = msg;
            for (char& ch : upper) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
            const auto nsPos = upper.find("NS-");
            if (nsPos != std::string::npos) {
                std::string code = "NS-";
                for (std::size_t k = nsPos + 3; k < upper.size() && std::isdigit(static_cast<unsigned char>(upper[k])); ++k) {
                    code += upper[k];
                }
                if (code.size() > 3) {
                    if (const auto found = market.findOrder(code)) {
                        return json{
                            {"engine", "C++17 Native DSA Engine"},
                            {"reply", "Order " + found->code + " (" + found->productName + " x" + std::to_string(found->quantity) +
                                      " at " + found->shopName + ") is currently **" + found->status + "**."},
                            {"cards", json::array()},
                            {"orderCard", toJson(*found)},
                            {"suggestions", json::array({"Find cheapest milk nearby", "Search Paracetamol"})},
                        };
                    }
                }
            }

            // Tokenize message and search via C++ Dual Tries
            std::vector<Product> matched;
            auto direct = market.suggest(msg, 3);
            if (!direct.empty()) matched.push_back(direct.front());
            else {
                std::string word;
                for (std::size_t i = 0; i <= msg.size(); ++i) {
                    const unsigned char c = i < msg.size() ? static_cast<unsigned char>(msg[i]) : 0;
                    if (std::isalnum(c)) word += static_cast<char>(std::tolower(c));
                    else if (word.size() >= 3) {
                        auto hits = market.suggest(word, 2);
                        if (!hits.empty()) { matched.push_back(hits.front()); break; }
                        word.clear();
                    } else word.clear();
                }
            }

            if (!matched.empty()) {
                const auto& prod = matched.front();
                const auto sr = market.search(prod.id, startNode, 3000, 3);
                json cards = json::array();
                for (const auto& m : sr.available) {
                    const auto& n = market.nodes().at(m.shop.node);
                    cards.push_back({
                        {"shopId", m.shop.id}, {"shopName", m.shop.name}, {"shopNode", m.shop.node},
                        {"area", n.area}, {"address", n.name}, {"productId", prod.id}, {"productName", prod.name},
                        {"price", m.listing.price}, {"quantity", m.listing.quantity.value_or(0)},
                        {"distance", m.distance}, {"acceptMinutes", m.shop.acceptMinutes},
                    });
                }
                std::string reply = sr.available.empty()
                    ? ("I found **" + prod.name + "** in the catalog, but no nearby shop currently has it in stock within 3 km.")
                    : ("Found **" + prod.name + "** at **" + sr.available.front().shop.name + "** for **Rs " +
                       std::to_string(sr.available.front().listing.price / 100) + "** (" +
                       std::to_string(sr.available.front().distance) + " m away). Tap Reserve below to lock it in!");
                return json{
                    {"engine", "C++17 Native DSA Engine"},
                    {"reply", reply},
                    {"cards", cards},
                    {"suggestions", json::array({"Compare milk & bread", "Check AA Batteries", "Track my order"})},
                };
            }

            return json{
                {"engine", "C++17 Native DSA Engine"},
                {"reply", "Ask me for any daily essential (like milk, bread, onions, paracetamol, or AA batteries) or share a pickup code like NS-1001 to check live stock via the C++17 DSA engine."},
                {"cards", json::array()},
                {"suggestions", json::array({"Find Milk nearby", "Search Paracetamol", "Check AA Batteries"})},
            };
        }));

        if (portable) {
            port = server.bind_to_any_port(host);
            if (port < 0) throw std::runtime_error("Could not find a free local port.");
        } else if (!server.bind_to_port(host, port)) {
            throw std::runtime_error("Could not bind the HTTP listener to the requested address and port.");
        }

        const auto address = "http://" + host + ':' + std::to_string(port);
        std::cout << "NearStock is listening on " << host << ':' << port << '\n'
                  << "Open " << address << " in your browser." << std::endl;
#ifdef _WIN32
        if (portable) {
            const std::wstring url(address.begin(), address.end());
            if (reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL)) <= 32) {
                std::cerr << "Copy the URL above into your browser to open NearStock.\n";
            }
        }
#endif
        if (!server.listen_after_bind()) throw std::runtime_error("The HTTP listener stopped unexpectedly.");
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "NearStock: " << error.what() << '\n';
        return 1;
    }
}
