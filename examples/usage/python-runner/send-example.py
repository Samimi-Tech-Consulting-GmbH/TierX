#!/usr/bin/env python3
"""Submit only the bundled synthetic fixture to an explicit fixed workflow URL."""

import argparse
from datetime import datetime, timezone
import getpass
import ipaddress
import json
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request
from uuid import uuid4


def target(value):
    parsed = urlsplit(value)
    if (
        parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or not parsed.hostname
    ):
        raise ValueError(
            "Use the fixed workflow URL without embedded credentials, query or fragment"
        )
    try:
        loopback = ipaddress.ip_address(parsed.hostname).is_loopback
    except ValueError:
        loopback = parsed.hostname == "localhost"
    if parsed.scheme != "https" and not (parsed.scheme == "http" and loopback):
        raise ValueError("HTTPS is required except for loopback HTTP")
    if not re.fullmatch(
        r"/api/v2/workflows/[a-z0-9][a-z0-9_-]{0,63}/tenants/[A-Za-z0-9_-]+/ingest",
        parsed.path,
    ):
        raise ValueError(
            "Use a fixed workflow/tenant ingestion URL, not a legacy ingestion endpoint"
        )
    return value


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, newurl):
        raise HTTPError(
            request.full_url, code, "Redirects are not accepted", headers, file
        )


def payload():
    value = json.loads(Path(__file__).with_name("example-alert.json").read_text())
    value.update(time=datetime.now(timezone.utc).isoformat(), event_id=str(uuid4()))
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument(
        "--send",
        action="store_true",
        help="Without this flag, validate/plan without sending",
    )
    args = parser.parse_args()
    args.url = target(args.url)
    value = payload()
    if not args.send:
        print(
            "Dry-run: fixed URL and synthetic fixture valid; --send submits one new alert"
        )
        return
    if not sys.stdin.isatty():
        raise ValueError(
            "An interactive terminal is required for hidden credential entry"
        )
    token = getpass.getpass("Fixed workflow ingestion credential (not echoed): ")
    if not token or "\r" in token or "\n" in token:
        raise ValueError("A nonempty workflow ingestion credential is required")
    request = Request(
        args.url,
        data=json.dumps(value).encode(),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
        },
    )
    opener = build_opener(ProxyHandler({}), NoRedirects())
    with opener.open(request, timeout=30) as response:
        accepted = json.load(response)
    print(
        json.dumps(
            {
                key: accepted[key]
                for key in ("run_id", "alert_id", "state")
                if key in accepted
            },
            indent=2,
        )
    )
    print("Open Debug in your authorized tenant scope and search for this run ID.")


if __name__ == "__main__":
    try:
        main()
    except HTTPError as error:
        raise SystemExit(
            f"Submission rejected: HTTP {error.code}; no response body or credential printed"
        ) from None
    except (OSError, ValueError, URLError):
        raise SystemExit(
            "Submission failed; inspect target/connectivity locally. Do not automatically retry an uncertain request."
        ) from None
