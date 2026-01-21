const { spawn } = Bun;
const path = require("path");
const fs = require("fs/promises");

const CONFIG_PATH = path.join(process.cwd(), "repos.json");

class GitCommit {
  constructor(hash, author, date, subject, refs, graph) {
    this.hash = hash;
    this.author = author;
    this.date = date;
    this.subject = subject;
    this.refs = refs ? refs.trim() : "";
    this.graph = graph; // Raw ASCII segment
  }

  isInternalStash() {
    return (this.subject.startsWith("index on ") || this.subject.startsWith("untracked files on ")) && !this.refs;
  }

  dump() {
    const isInternal = this.isInternalStash();
    return {
      hash: isInternal ? null : this.hash,
      author: isInternal ? null : this.author,
      date: isInternal ? null : this.date,
      subject: isInternal ? null : this.subject,
      refs: isInternal ? "" : this.refs,
      graph: isInternal ? this.graph.replace("*", "|") : this.graph,
      isGraphOnly: isInternal
    };
  }
}

/**
 * Parses raw git log --graph output into a structured model.
 */
class GraphParser {
  static parse(rawOutput) {
    const lines = rawOutput.split("\n").filter(l => l);
    return lines.map(line => {
      const hashMatch = line.match(/[a-f0-9]{40}/);
      
      if (!hashMatch) {
        return { graph: line.trimEnd(), isGraphOnly: true };
      }

      const hashIndex = hashMatch.index;
      const graph = line.substring(0, hashIndex);
      const metadata = line.substring(hashIndex);
      
      const [hash, author, date, subject, refs] = metadata.split("|");
      const commit = new GitCommit(hash, author, date, subject, refs, graph);
      return commit.dump();
    });
  }
}

async function saveRepos(repos) {
  const tempPath = `${CONFIG_PATH}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(repos, null, 2));
  await fs.rename(tempPath, CONFIG_PATH);
}

async function loadRepos() {
  try {
    const content = await fs.readFile(CONFIG_PATH, "utf-8");
    return JSON.parse(content);
  } catch (e) {
    return [];
  }
}

let currentRepoPath = null;

async function execGit(args) {
  const cwd = currentRepoPath || process.cwd();
  try {
    await fs.access(cwd);
  } catch (e) {
    throw new Error(`Directory not found: ${cwd}`);
  }

  const proc = spawn(["git.exe", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  const text = await new Response(proc.stdout).text();
  const error = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    throw new Error(error.trim() || text.trim() || `Git command failed with exit code ${exitCode}`);
  }

  return text;
}

const server = Bun.serve({
  port: process.env.PORT || 4000,
  hostname: "localhost",
  async fetch(req) {
    const url = new URL(req.url);

    try {
      if (url.pathname === "/") return new Response(Bun.file("src/index.html"), { headers: { "Content-Type": "text/html" } });
      if (url.pathname === "/style.css") return new Response(Bun.file("src/style.css"), { headers: { "Content-Type": "text/css" } });
      if (url.pathname === "/app.js") return new Response(Bun.file("src/app.js"), { headers: { "Content-Type": "text/javascript" } });

      if (url.pathname === "/api/repos" && req.method === "GET") {
        return Response.json({ repos: await loadRepos(), currentRepoPath });
      }

      if (url.pathname === "/api/repos" && req.method === "POST") {
        const { repoPath } = await req.json();
        const absolutePath = path.resolve(repoPath).replace(/\/g, "/");
        try {
          await fs.access(absolutePath);
        } catch (e) {
          return new Response("Directory does not exist", { status: 400 });
        }
        const proc = spawn(["git.exe", "rev-parse", "--is-inside-work-tree"], { cwd: absolutePath });
        if ((await proc.exited) !== 0) return new Response("Invalid git repository path", { status: 400 });

        const repos = await loadRepos();
        if (!repos.includes(absolutePath)) {
          repos.push(absolutePath);
          await saveRepos(repos);
        }
        currentRepoPath = absolutePath;
        return Response.json({ success: true, currentRepoPath });
      }

      if (url.pathname === "/api/repos/select" && req.method === "POST") {
        const { repoPath } = await req.json();
        currentRepoPath = repoPath.replace(/\/g, "/");
        return Response.json({ success: true });
      }

      if (url.pathname === "/api/repos/delete" && req.method === "POST") {
        const { repoPath } = await req.json();
        const repos = await loadRepos();
        const filtered = repos.filter(p => p !== repoPath);
        await saveRepos(filtered);
        if (currentRepoPath === repoPath) currentRepoPath = null;
        return Response.json({ success: true });
      }

      // Consolidated Graph API
      if (url.pathname === "/api/log") {
        let stashRefs = [];
        let stashes = [];
        try {
          const stashList = await execGit(["stash", "list"]);
          const stashLines = stashList.split("\n").filter(l => l.trim());
          stashRefs = stashLines.map(l => l.match(/(stash@{\d+})/)?.[0]).filter(Boolean);
          stashes = stashLines.map(line => {
             const match = line.match(/^stash@\{(\d+)\}: (.*)$/);
             return match ? { id: match[1], message: match[2] } : null;
          }).filter(Boolean);
        } catch (e) {}

        const logOutput = await execGit(["log", "--graph", "--all", ...stashRefs, "--pretty=format:%H|%an|%ar|%s|%d", "-n", "100"]);
        const nodes = GraphParser.parse(logOutput);
        
        const branchesOutput = await execGit(["branch", "-a"]);
        const branches = branchesOutput.split("\n").filter(l => l.trim()).map(b => ({
          name: b.replace("*", "").trim(),
          isCurrent: b.startsWith("*")
        }));

        return Response.json({
          nodes,
          branches,
          stashes
        });
      }

      if (url.pathname === "/api/stash" && req.method === "POST") {
        const { message } = await req.json();
        await execGit(message ? ["stash", "push", "-m", message] : ["stash"]);
        return Response.json({ success: true });
      }

      if (url.pathname === "/api/stash/pop" && req.method === "POST") {
        const { id } = await req.json();
        await execGit(["stash", "pop", `stash@{\"${id}\"}}`]);
        return Response.json({ success: true });
      }

      if (url.pathname === "/api/status") {
        const output = await execGit(["status", "--porcelain"]);
        return Response.json({ files: output.split("\n").filter(l => l).map(line => ({ status: line.substring(0, 2), path: line.substring(3) })) });
      }

      if (url.pathname === "/api/repo-info") {
        return Response.json({ name: currentRepoPath ? path.basename(currentRepoPath) : "No Repo Selected" });
      }

      if (url.pathname === "/api/diff") {
        const hash = url.searchParams.get("hash"), filePath = url.searchParams.get("path");
        let args = hash === "staged" ? ["diff", "--cached", "--", filePath] : hash === "unstaged" ? ["diff", "--", filePath] : ["diff", `${hash}^..${hash}`, "--", filePath];
        return Response.json({ diff: await execGit(args) });
      }

      if (url.pathname.startsWith("/api/commit/")) {
        const hash = url.pathname.split("/").pop();
        const info = await execGit(["show", "--quiet", "--pretty=format:%H|%an|%ae|%ad|%B", hash]);
        const [h, author, email, date, ...bodyParts] = info.split("|");
        const files = await execGit(["show", "--pretty=format:", "--name-status", hash]);
        return Response.json({ hash: h, author, email, date, body: bodyParts.join("|"), files });
      }

      if (req.method === "POST") {
        const body = await req.json();
        if (url.pathname === "/api/checkout") await execGit(["checkout", body.branch]);
        if (url.pathname === "/api/stage") await execGit(["add", body.path]);
        if (url.pathname === "/api/unstage") await execGit(["reset", "HEAD", "--", body.path]);
        if (url.pathname === "/api/commit") await execGit(["commit", "-m", body.message]);
        return Response.json({ success: true });
      }

      return new Response("Not Found", { status: 404 });
    } catch (e) {
      console.error(`Error handling ${url.pathname}:`, e);
      return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: { "Content-Type": "application/json" } });
    }
  },
});

console.log(`Listening on http://${server.hostname}:${server.port}`);

process.on("SIGINT", () => { server.stop(); process.exit(0); });
