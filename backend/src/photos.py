"""Handover photos: the home snaps the clothes at handover, as proof of delivery.

On AWS (env PHOTO_BUCKET set) photos go straight from the browser to S3 with a
presigned PUT (5 min), and are read back with a presigned GET (1 h). The Lambda
never touches the bytes.

Locally (no PHOTO_BUCKET) the same flow runs against an in-memory dict:
the upload URL is /api/local-photos/<photoKey>, which app.py serves (PUT and GET).

Keys look like photos/<receiverId>/<pledgeId>/<uuid>.<ext>.
"""
import os
import re
import threading
import time
import uuid
from collections import OrderedDict

CONTENT_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
EXT_TYPES = {v: k for k, v in CONTENT_TYPES.items()}
UPLOAD_EXPIRY = 5 * 60
READ_EXPIRY = 60 * 60
MAX_BYTES = 3 * 1024 * 1024
LOCAL_MAX_PHOTOS = 200

KEY_RE = re.compile(r"^photos/([\w-]+)/([\w-]+)/([0-9a-f]{32})\.(jpg|png|webp)$")


class PhotoError(Exception):
    """Something about a photo upload is wrong; message is safe to show."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def bucket():
    return os.environ.get("PHOTO_BUCKET") or None


_S3 = None


def _s3():
    global _S3
    if _S3 is None:
        import boto3
        from botocore.config import Config

        _S3 = boto3.client(
            "s3",
            region_name=os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION"),
            config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
        )
    return _S3


def prefix_for(rid, pid):
    return f"photos/{rid}/{pid}/"


def key_matches(key, rid, pid):
    """True when key is a well-formed photo key for exactly this pledge."""
    if not isinstance(key, str):
        return False
    m = KEY_RE.match(key)
    return bool(m) and m.group(1) == rid and m.group(2) == pid


# ------------------------------------------------------------ local store

_lock = threading.Lock()
_issued = {}  # key -> (content_type, expires_at)
_local = OrderedDict()  # key -> (content_type, bytes)


def _sniff(data):
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def put_local(key, data, content_type=None):
    """Store an upload for a key that photo-url issued. Raises PhotoError."""
    if bucket():
        raise PhotoError("Not found", 404)
    now = time.time()
    with _lock:
        issued = _issued.get(key)
    if not issued or issued[1] < now:
        raise PhotoError("This upload link has expired. Ask for a new one.", 403)
    want = issued[0]
    if content_type and content_type.split(";")[0].strip().lower() != want:
        raise PhotoError(f"Upload the photo as {want}.")
    if not data:
        raise PhotoError("The photo is empty.")
    if len(data) > MAX_BYTES:
        raise PhotoError("Photo is too large. Keep it under 3 MB.", 413)
    if _sniff(data) != want:
        raise PhotoError("That file doesn't look like a JPEG, PNG or WebP photo.")
    with _lock:
        _issued.pop(key, None)
        _local[key] = (want, bytes(data))
        while len(_local) > LOCAL_MAX_PHOTOS:
            _local.popitem(last=False)


def get_local(key):
    """(content_type, bytes) or None."""
    if bucket():
        return None
    with _lock:
        return _local.get(key)


# ------------------------------------------------------------ public API


def make_upload(rid, pid, content_type):
    """Presigned (or local) upload target for one handover photo."""
    ext = CONTENT_TYPES.get((content_type or "").lower())
    if not ext:
        raise PhotoError("Photo must be JPEG, PNG or WebP.")
    content_type = content_type.lower()
    key = f"{prefix_for(rid, pid)}{uuid.uuid4().hex}.{ext}"
    b = bucket()
    if b:
        url = _s3().generate_presigned_url(
            "put_object",
            Params={"Bucket": b, "Key": key, "ContentType": content_type},
            ExpiresIn=UPLOAD_EXPIRY,
            HttpMethod="PUT",
        )
    else:
        with _lock:
            now = time.time()
            for k in [k for k, (_, exp) in _issued.items() if exp < now]:
                _issued.pop(k, None)
            _issued[key] = (content_type, now + UPLOAD_EXPIRY)
        url = f"/api/local-photos/{key}"
    return {
        "uploadUrl": url,
        "method": "PUT",
        "headers": {"content-type": content_type},
        "photoKey": key,
        "expiresIn": UPLOAD_EXPIRY,
        "maxBytes": MAX_BYTES,
    }


def exists(key):
    """Was the photo actually uploaded? On S3 a failed check that isn't a clear
    'not there' counts as present, so a permissions hiccup never blocks a handover."""
    b = bucket()
    if not b:
        with _lock:
            return key in _local
    try:
        _s3().head_object(Bucket=b, Key=key)
        return True
    except Exception as e:  # botocore ClientError
        code = str(getattr(e, "response", {}).get("Error", {}).get("Code", ""))
        if code in ("404", "NoSuchKey", "NotFound"):
            return False
        return True


def read_url(key):
    """URL a browser can load the photo from, or None."""
    if not key:
        return None
    b = bucket()
    if b:
        try:
            return _s3().generate_presigned_url(
                "get_object", Params={"Bucket": b, "Key": key}, ExpiresIn=READ_EXPIRY
            )
        except Exception:
            return None
    return f"/api/local-photos/{key}"
