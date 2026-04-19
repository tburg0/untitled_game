import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import type { LeagueStreamEvent } from "../src/game/simulation/api.js";
import { LeagueRepository } from "./LeagueRepository.js";
import { LeagueRuntime } from "./LeagueRuntime.js";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
const PROJECT_ROOT = process.cwd();
const DIST_DIR = resolve(PROJECT_ROOT, "dist");
const DATABASE_PATH = resolve(PROJECT_ROOT, "data", "league.sqlite");

await mkdir(resolve(PROJECT_ROOT, "data"), { recursive: true });

const repository = new LeagueRepository(DATABASE_PATH);
const runtime = LeagueRuntime.boot(repository);

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApiRequest(request, response, url);
      return;
    }

    await handleStaticRequest(response, url.pathname);
  } catch (error) {
    console.error("Server error", error);
    sendJson(response, 500, { error: "Internal server error." });
  }
});

server.on("error", (error) => {
  if ("code" in error && error.code === "EADDRINUSE") {
    console.error(
      `Port ${PORT} is already in use. Stop the old backend process or start this server with a different PORT.`
    );
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  console.log(`Infinite Arena backend running at http://${HOST}:${PORT}`);
});

async function handleApiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<void> {
  switch (`${request.method} ${url.pathname}`) {
    case "GET /api/health":
      sendJson(response, 200, { ok: true });
      return;
    case "GET /api/bootstrap":
      sendJson(response, 200, runtime.getSnapshot());
      return;
    case "GET /api/live":
      sendJson(response, 200, runtime.getLive());
      return;
    case "GET /api/dashboard":
      sendJson(response, 200, runtime.getDashboard());
      return;
    case "GET /api/fighters":
      sendJson(response, 200, { fighters: runtime.getRoster() });
      return;
    case "GET /api/hall-of-fame":
      sendJson(response, 200, { fighters: runtime.getHallOfFame() });
      return;
    case "GET /api/memorials":
      sendJson(response, 200, { memorials: runtime.getMemorials() });
      return;
    case "GET /api/history":
      sendJson(response, 200, { history: runtime.getHistory() });
      return;
    case "GET /api/events":
      handleSseRequest(request, response);
      return;
    case "POST /api/fighters": {
      const payload = await readJsonBody<Record<string, unknown>>(request);
      if (!isCreateFighterPayload(payload)) {
        sendJson(response, 400, { error: "Invalid fighter payload." });
        return;
      }

      const fighter = runtime.addUserFighter(payload);
      sendJson(response, 201, {
        fighter,
        dashboard: runtime.getDashboard()
      });
      return;
    }
    default:
      sendJson(response, 404, { error: "Not found." });
  }
}

function handleSseRequest(
  request: IncomingMessage,
  response: ServerResponse
): void {
  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });

  sendSseEvent(response, {
    type: "snapshot",
    snapshot: runtime.getSnapshot()
  });

  const unsubscribe = runtime.subscribe((event) => {
    sendSseEvent(response, event);
  });

  const heartbeat = setInterval(() => {
    sendSseEvent(response, {
      type: "heartbeat",
      now: new Date().toISOString()
    });
  }, 15000);

  request.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
    response.end();
  });
}

async function handleStaticRequest(
  response: ServerResponse,
  pathname: string
): Promise<void> {
  const normalized = pathname === "/" ? "/index.html" : normalize(pathname);
  const assetPath = resolve(DIST_DIR, `.${normalized}`);

  if (existsSync(assetPath) && assetPath.startsWith(DIST_DIR)) {
    response.writeHead(200, {
      "Content-Type": contentTypeFor(assetPath)
    });
    createReadStream(assetPath).pipe(response);
    return;
  }

  const indexPath = join(DIST_DIR, "index.html");
  if (!existsSync(indexPath)) {
    sendJson(response, 404, {
      error: "Frontend build not found. Run `npm run build` first for preview/start."
    });
    return;
  }

  const html = await readFile(indexPath);
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(html);
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  return (raw ? JSON.parse(raw) : {}) as T;
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function sendSseEvent(
  response: ServerResponse,
  event: LeagueStreamEvent
): void {
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

function contentTypeFor(filePath: string): string {
  switch (extname(filePath)) {
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".ico":
      return "image/x-icon";
    case ".html":
    default:
      return "text/html; charset=utf-8";
  }
}

function isCreateFighterPayload(payload: Record<string, unknown>): payload is {
  name: string;
  epithet: string;
  hometown: string;
  archetype: string;
  personality: string;
  temperament: string;
  preferredSport: string;
  style: string;
  weapon: string;
  shield: string;
  signatureMove: string;
  quirk: string;
  bio: string;
  aggression: number;
  teamwork: number;
  showmanship: number;
  survival: number;
} {
  const stringFields = [
    "name",
    "epithet",
    "hometown",
    "archetype",
    "personality",
    "temperament",
    "preferredSport",
    "style",
    "weapon",
    "shield",
    "signatureMove",
    "quirk",
    "bio"
  ] as const;

  const numberFields = ["aggression", "teamwork", "showmanship", "survival"] as const;

  return (
    stringFields.every((field) => typeof payload[field] === "string") &&
    numberFields.every((field) => typeof payload[field] === "number")
  );
}
