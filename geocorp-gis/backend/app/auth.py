import base64
import hashlib
import hmac
import json
import os
import time

from fastapi import Header, HTTPException, Query, Request

from .db import get_conn

SECRET = os.environ.get("JWT_SECRET", "geocorp-dev-secret-change-in-prod").encode()

def create_token(user_id: str, email: str, org_id: str) -> str:
    payload = base64.urlsafe_b64encode(json.dumps({
        "sub": user_id, "email": email, "org": org_id, "exp": int(time.time()) + 43200
    }).encode()).decode()
    sig = hmac.new(SECRET, payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"

def decode_token(token: str) -> dict:
    try:
        payload, sig = token.split(".", 1)
        expected = hmac.new(SECRET, payload.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            raise ValueError("bad sig")
        data = json.loads(base64.urlsafe_b64decode(payload.encode()))
        if data.get("exp", 0) < int(time.time()):
            raise ValueError("expired")
        return data
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired authentication token")

def get_auth_context(
    request: Request,
    authorization: str | None = Header(default=None),
    x_auth_token: str | None = Header(default=None),
    x_organization_id: str | None = Header(default=None),
    token: str | None = Query(default=None),
    org: str | None = Query(default=None),
):
    raw_token = None
    if authorization and authorization.lower().startswith("bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()
    elif x_auth_token:
        raw_token = x_auth_token.strip()
    elif token:
        raw_token = token.strip()
    elif request.cookies.get("geocorp_sid"):
        raw_token = request.cookies.get("geocorp_sid")

    if not raw_token:
        print(f"[AUTH 401] missing token path={request.url.path} auth_hdr={bool(authorization)} cookies={list(request.cookies.keys())}", flush=True)
        raise HTTPException(status_code=401, detail="Authentication required")

    try:
        claims = decode_token(raw_token)
    except HTTPException as exc:
        print(f"[AUTH 401] bad token path={request.url.path} token_prefix={raw_token[:16]}", flush=True)
        raise exc
    org_id = x_organization_id or org or claims.get("org")
    with get_conn() as conn:
        user = conn.execute("SELECT id, email, name, is_active FROM users WHERE id = ?", (claims["sub"],)).fetchone()
        if not user or not user["is_active"]:
            raise HTTPException(status_code=403, detail="Account inactive or missing")
        mem = conn.execute(
            """SELECT m.organization_id, r.permissions_json, r.name as role_name
               FROM organization_members m LEFT JOIN roles r ON m.role_id = r.id
               WHERE m.user_id = ? AND m.organization_id = ?""",
            (user["id"], org_id)
        ).fetchone()
        if not mem:
            raise HTTPException(status_code=403, detail="User is not a member of this organization")
        perms = set(json.loads(mem["permissions_json"])) if mem["permissions_json"] else set()
        return {
            "user_id": user["id"],
            "email": user["email"],
            "name": user["name"],
            "org_id": org_id,
            "role_name": mem["role_name"],
            "permissions": perms,
        }

def require_perm(ctx: dict, perm: str):
    if perm not in ctx["permissions"]:
        raise HTTPException(status_code=403, detail=f"Missing required permission: {perm}")
