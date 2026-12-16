#!/usr/bin/env python3
"""Fetch one URL through an optional SOCKS5 proxy and print the body.

Used by tools/crawl-html.mjs when a SOCKS5 endpoint is configured. Retries
connection/proxy failures (including intermittent SOCKS authentication
errors) but never retries Cloudflare/HTTP blocks. Credentials are read from
the KK_SOCKS5_PROXY environment variable and are never printed.
"""

import os
import sys
import time

try:
    import httpx
except ImportError:
    sys.stderr.write("httpx is required: python3 -m pip install 'httpx[socks]'\n")
    sys.exit(2)


def main():
    if len(sys.argv) != 2:
        sys.stderr.write("Usage: socks_fetch.py <url>\n")
        return 2
    url = sys.argv[1]
    proxy = os.environ.get("KK_SOCKS5_PROXY", "").strip()
    if proxy.startswith("socks5://"):
        proxy = "socks5h://" + proxy[len("socks5://"):]
    retries = max(1, int(os.environ.get("KK_SOCKS_RETRIES", "4")))
    delay = max(0.0, float(os.environ.get("KK_SOCKS_DELAY", "1.5")))
    timeout = max(1.0, float(os.environ.get("KK_SOCKS_TIMEOUT", "30")))
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }

    last_error = None
    for attempt in range(retries):
        try:
            client_kwargs = {
                "timeout": timeout,
                "follow_redirects": True,
                "headers": headers,
            }
            if proxy:
                client_kwargs["proxy"] = proxy
            with httpx.Client(**client_kwargs) as client:
                response = client.get(url)
            sys.stdout.write(response.text)
            if response.status_code >= 400:
                sys.stderr.write(f"HTTP {response.status_code}\n")
                if response.status_code in (403, 429, 503):
                    return 30
                return 31
            return 0
        except Exception as error:  # Proxy/auth/network failures are retried.
            last_error = error
            if attempt + 1 < retries and delay > 0:
                time.sleep(delay * (attempt + 1))
    sys.stderr.write(f"fetch failed: {type(last_error).__name__}\n")
    return 2


if __name__ == "__main__":
    sys.exit(main())
