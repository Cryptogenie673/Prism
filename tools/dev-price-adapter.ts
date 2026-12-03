import type { Plugin } from "vite";
import { demoPrices } from "../server/demo-prices.ts";

export function demoPriceAdapter(): Plugin {
  return {
    name: "demo-price-adapter",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const mode = url.pathname === "/api/demo-candles" ? "candles"
          : url.pathname === "/api/demo-current-prices" ? "current" : null;
        if (!mode) return next();
        try {
          // The service has a GET-only contract. Normalize uncommon HTTP methods before constructing a Request.
          const request = new Request(url, { method: req.method === "GET" ? "GET" : "POST" });
          const response = await demoPrices(request, mode);
          res.statusCode = response.status;
          response.headers.forEach((value, name) => res.setHeader(name, value));
          res.end(await response.text());
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
