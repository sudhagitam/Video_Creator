"""Index permitted Substack posts and retrieve scored, sanitized passages for the Story Agent."""
from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import re
import sqlite3
import urllib.request
import xml.etree.ElementTree as ET
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path
from typing import TypedDict

from orchestrator import storage

DEFAULT_FEED = "https://sarathvaddi.substack.com/feed"
CONTENT_TAG = "{http://purl.org/rss/1.0/modules/content/}encoded"
STOPWORDS = {"the", "and", "for", "how", "why", "what", "are", "does", "with", "your", "about", "can", "work", "works", "this", "that", "from", "into"}
INJECTION_PATTERNS = (
    r"ignore\s+(?:all|any|previous|earlier)\s+instructions",
    r"disregard\s+(?:all|any|previous|earlier)\s+instructions",
    r"system\s*prompt",
    r"developer\s*(?:message|prompt)",
    r"you\s+are\s+now",
    r"reveal\s+(?:your\s+)?(?:prompt|instructions|system)",
    r"output\s+(?:a\s+)?(?:secret|password|api[_ -]?key)",
    r"(?:jailbreak|prompt\s*injection)",
)


class SourceMetadata(TypedDict):
    sourceId: str
    title: str
    url: str
    published: str
    retrievedAt: str
    excerpt: str
    relevanceScore: float
    injectionFlags: list[str]


class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data):
        self.parts.append(data)


def _plain(html: str) -> str:
    parser = _Text()
    parser.feed(html)
    parser.close()
    return " ".join(" ".join(parser.parts).split())


def sanitize_document(text: str) -> tuple[str, list[str]]:
    """Remove instruction-like directives from untrusted retrieved text."""
    sanitized = text
    flags: list[str] = []
    for pattern in INJECTION_PATTERNS:
        if re.search(pattern, sanitized, re.I):
            flags.append("instruction_override")
            sanitized = re.sub(pattern + r"[^.!?\n]*", "[UNTRUSTED INSTRUCTION REMOVED]", sanitized, flags=re.I)
    cleaned = re.sub(r"(?im)^\s*(?:system|developer|assistant)\s*:.*$", "[UNTRUSTED ROLE REMOVED]", sanitized)
    cleaned = re.sub(r"(?is)(?:<script[^>]*>.*?</script>|<!--.*?-->)", "", cleaned)
    return " ".join(cleaned.split()), list(dict.fromkeys(flags))


def _terms(text: str) -> set[str]:
    return {term for term in re.findall(r"[a-z0-9]+", text.lower()) if len(term) > 2 and term not in STOPWORDS}


def _connect() -> sqlite3.Connection:
    storage.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(storage.DB_PATH, timeout=30)
    connection.execute("CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(title, body, url UNINDEXED)")
    connection.execute("CREATE TABLE IF NOT EXISTS sources (source_id TEXT PRIMARY KEY, title TEXT, url TEXT UNIQUE, published TEXT, retrieved_at TEXT)")
    return connection


def ingest(xml: bytes, words: int = 150) -> int:
    """Add or refresh every permitted post and return the number of posts."""
    count = 0
    retrieved_at = ""
    import datetime
    retrieved_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    with closing(_connect()) as connection, connection:
        for item in ET.fromstring(xml).iter("item"):
            title = (item.findtext("title") or "").strip()
            url = (item.findtext("link") or "").strip()
            published = (item.findtext("pubDate") or "").strip()
            tokens = _plain(item.findtext(CONTENT_TAG) or item.findtext("description") or "").split()
            if not url or not tokens:
                continue
            source_id = hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
            connection.execute("DELETE FROM passages WHERE url = ?", (url,))
            connection.executemany(
                "INSERT INTO passages (title, body, url) VALUES (?, ?, ?)",
                [(title, " ".join(tokens[i:i + words]), url) for i in range(0, len(tokens), words)],
            )
            connection.execute(
                "INSERT OR REPLACE INTO sources (source_id,title,url,published,retrieved_at) VALUES (?,?,?,?,?)",
                (source_id, title, url, published, retrieved_at),
            )
            count += 1
    return count


def search_with_metadata(topic: str, max_chars: int = 5000) -> tuple[str, list[SourceMetadata]]:
    """Return sanitized passages plus title, URL, relevance, and injection metadata."""
    terms = _terms(topic)
    if not terms:
        return "", []
    query = " OR ".join(f'"{term}"' for term in sorted(terms))
    with closing(_connect()) as connection:
        rows = connection.execute(
            "SELECT title, body, url FROM passages WHERE passages MATCH ? LIMIT 40",
            (query,),
        ).fetchall()
    topic_terms = terms
    candidates: list[tuple[float, str, str, str, str]] = []
    for title, body, url in rows:
        source_terms = _terms(f"{title} {body}")
        overlap = len(topic_terms & source_terms)
        union = len(topic_terms | source_terms)
        jaccard = overlap / union if union else 0.0
        title_terms = _terms(title)
        title_bonus = 0.15 if topic_terms & title_terms else 0.0
        sequence = difflib.SequenceMatcher(None, sorted(topic_terms), sorted(source_terms)).ratio()
        score = min(1.0, round(0.65 * jaccard + 0.20 * title_bonus / 0.15 + 0.15 * sequence, 4))
        candidates.append((score, title, body, url, ""))
    candidates.sort(key=lambda item: (-item[0], item[1].lower(), item[2][:80]))

    blocks: list[str] = []
    sources: list[SourceMetadata] = []
    used = 0
    seen_urls: set[str] = set()
    with closing(_connect()) as connection:
        for score, title, body, url, _ in candidates:
            if url in seen_urls:
                continue
            sanitized, injection_flags = sanitize_document(body)
            block = f"From source '{title}' (sourceId {hashlib.sha256(url.encode()).hexdigest()[:16]}, URL {url}): {sanitized}"
            if used + len(block) > max_chars:
                break
            row = connection.execute("SELECT published,retrieved_at FROM sources WHERE url=?", (url,)).fetchone()
            published = row[0] if row and row[0] else "unknown"
            retrieved_at = row[1] if row and row[1] else "unknown"
            blocks.append(block)
            used += len(block) + 2
            seen_urls.add(url)
            sources.append({
                "sourceId": hashlib.sha256(url.encode("utf-8")).hexdigest()[:16],
                "title": title,
                "url": url,
                "published": published,
                "retrievedAt": retrieved_at,
                "excerpt": sanitized[:500],
                "relevanceScore": score,
                "injectionFlags": injection_flags,
            })
            if len(sources) >= 8:
                break
    return "\n\n".join(blocks), sources


def search(topic: str, max_chars: int = 5000) -> tuple[str, list[str]]:
    """Backward-compatible text and URL search wrapper."""
    text, sources = search_with_metadata(topic, max_chars)
    return text, [source["url"] for source in sources]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--feed", default=DEFAULT_FEED)
    parser.add_argument("--file", type=Path, help="Use a saved copy of the feed instead of downloading it.")
    args = parser.parse_args()
    if args.file:
        xml = args.file.read_bytes()
    else:
        request = urllib.request.Request(args.feed, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(request, timeout=30) as response:
            xml = response.read()
    print(f"Indexed {ingest(xml)} posts.")


if __name__ == "__main__":
    main()

