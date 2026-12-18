"use strict";
// TMDB client: one rate-limited request queue with two priorities. Requests made for someone who
// is waiting (live) always go before the ones of the catalog pre-warming (background), so warming
// up never makes a viewer wait. The API key is never logged: errors name the path only.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Tmdb {
  constructor({ apiKey, apiUrl = "https://api.themoviedb.org/3", rps = 15, maxInFlight = 8, timeoutMs = 10000, retryDelayMs = 1000 }) {
    this.apiKey = apiKey;
    this.apiUrl = apiUrl.replace(/\/+$/, "");
    this.interval = 1000 / rps;
    this.maxInFlight = maxInFlight;
    this.timeoutMs = timeoutMs;
    this.retryDelayMs = retryDelayMs;
    this.live = [];
    this.background = [];
    this.inFlight = 0;
    this.nextStart = 0;
    this.timer = null;
  }

  get(path, params = {}, { background = false } = {}) {
    return new Promise((resolve, reject) => {
      (background ? this.background : this.live).push({ path, params, resolve, reject });
      this.pump();
    });
  }

  pump() {
    if (this.timer) return;
    while (this.inFlight < this.maxInFlight) {
      const queue = this.live.length ? this.live : this.background;
      if (!queue.length) return;
      const wait = this.nextStart - Date.now();
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.pump();
        }, wait);
        return;
      }
      const job = queue.shift();
      this.nextStart = Date.now() + this.interval;
      this.inFlight++;
      this.request(job.path, job.params)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.inFlight--;
          this.pump();
        });
    }
  }

  async request(path, params) {
    const url = new URL(this.apiUrl + path);
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, String(value));
    }
    const headers = { accept: "application/json" };
    // A v4 read access token is a long JWT, a v3 key is 32 characters.
    if (this.apiKey.length > 64) headers.authorization = "Bearer " + this.apiKey;
    else url.searchParams.set("api_key", this.apiKey);

    for (let attempt = 1; ; attempt++) {
      let res;
      try {
        res = await fetch(url, { headers, signal: AbortSignal.timeout(this.timeoutMs) });
      } catch (err) {
        if (attempt >= 3) throw new Error("TMDB " + path + ": " + (err && err.name === "TimeoutError" ? "timeout" : "network error"));
        await sleep(this.retryDelayMs * attempt);
        continue;
      }
      if (res.ok) return res.json();
      await res.arrayBuffer().catch(() => {}); // frees the connection
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const header = res.headers.get("retry-after");
        const seconds = header === null ? NaN : Number(header);
        await sleep(Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, 10000) : this.retryDelayMs * attempt);
        continue;
      }
      const error = new Error("TMDB " + path + ": HTTP " + res.status);
      error.status = res.status;
      throw error;
    }
  }
}

module.exports = { Tmdb };
