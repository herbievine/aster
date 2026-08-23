import { serve } from "@hono/node-server";
import { config } from "dotenv";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { vlmConfigured } from "./lib/vlm.js";
import { plans } from "./routes/plans.js";
import { PRODUCT_CATEGORIES, products } from "./routes/products.js";
import { receipts } from "./routes/receipts.js";
import { EQUIPMENT, PROTEINS, recipes } from "./routes/recipes.js";

config();

const TOKEN = process.env.API_TOKEN ?? "";

const app = new Hono();

app.use(
  "*",
  cors({
    origin: process.env.CORS_ORIGIN ?? "*",
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    maxAge: 600,
  }),
);

// Bearer-token gate (health is public; open when no token configured).
app.use("*", async (c, next) => {
  if (c.req.path === "/health") return next();
  if (!TOKEN || c.req.header("authorization") === `Bearer ${TOKEN}`) return next();
  return c.json({ error: "unauthorized" }, 401);
});

const routes = app
  .get("/health", (c) => c.json({ ok: true }))

  /**
   * The closed vocabularies the client builds its pickers from, served rather
   * than duplicated in the web bundle — a category the API would reject is not
   * a category the UI should be able to offer.
   *
   * `ocr` says whether receipt scanning is available at all, so the client can
   * offer the photo button or fall back to manual entry instead of finding out
   * only when an upload fails. `scanner` says which reader answers.
   */
  .get("/meta", (c) =>
    c.json({
      categories: PRODUCT_CATEGORIES,
      proteins: PROTEINS,
      equipment: EQUIPMENT,
      units: ["kg", "L", "unit"],
      ocr: vlmConfigured() || Boolean(process.env.GOOGLE_VISION_API_KEY),
      // Which reader is live. "model" sees the page and handles any layout;
      // "ocr" is the deterministic parser, which only knows the layouts it was
      // written for. Shown in settings so a bad scan has an explanation.
      scanner: vlmConfigured() ? "model" : process.env.GOOGLE_VISION_API_KEY ? "ocr" : null,
    }),
  )

  /** Shops you have shopped at, with how many receipts each has. */
  .get("/vendors", (c) => {
    const rows = db
      .select({
        id: schema.vendors.id,
        name: schema.vendors.name,
        slug: schema.vendors.slug,
        receipts: sql<number>`count(${schema.receipts.id})`,
      })
      .from(schema.vendors)
      .leftJoin(schema.receipts, eq(schema.receipts.vendorId, schema.vendors.id))
      .groupBy(schema.vendors.id)
      .orderBy(schema.vendors.name)
      .all();
    return c.json(rows);
  })

  .route("/products", products)
  .route("/receipts", receipts)
  .route("/recipes", recipes)
  .route("/plans", plans);

export type AppType = typeof routes;

serve({ fetch: app.fetch, port: Number(process.env.PORT) || 3000 }, (info) => {
  console.log(`aster api on http://localhost:${info.port}`);
});
