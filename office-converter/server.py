"""Internal PPTX rendering service. Accepts PPTX bytes and returns a PDF."""
import hmac
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from xml.etree import ElementTree

LIMIT = 15 * 1024**2
MAX_PDF = 30 * 1024**2
SLOTS = BoundedSemaphore(2)
NS = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
KEY = os.environ['OFFICE_CONVERTER_TOKEN']


def slide_count(data):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as package:
            entries = package.infolist()
            if (len(entries) > 2500 or sum(e.file_size for e in entries) > 120 * 1024**2
                    or '[Content_Types].xml' not in package.namelist()):
                raise ValueError()
            part = package.getinfo('ppt/presentation.xml')
            if part.file_size > 256 * 1024:
                raise ValueError()
            root = ElementTree.fromstring(package.read(part))
            slides = root.findall(f'{NS}sldIdLst/{NS}sldId')
            if root.tag != f'{NS}presentation' or not slides:
                raise ValueError()
            return len(slides)
    except (KeyError, ValueError, zipfile.BadZipFile, ElementTree.ParseError) as exc:
        raise ValueError('Invalid PowerPoint file. A valid .pptx is required.') from exc


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, body, mime, pages=None):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.cors()
        if pages:
            self.send_header('X-Slide-Count', str(pages))
        self.end_headers()
        self.wfile.write(body)

    def error(self, status, message):
        self.respond(status, json.dumps({'message': message}).encode(), 'application/json')

    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Expose-Headers', 'X-Slide-Count')

    def do_OPTIONS(self):
        if self.path != '/pptx/pdf':
            return self.error(404, 'Not found.')
        self.send_response(204)
        self.cors()
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        self.end_headers()

    def authorized(self, length):
        header = self.headers.get('Authorization', '')
        origin = self.headers.get('Origin', '')
        if not origin:
            return hmac.compare_digest(header.encode(), f'Bearer {KEY}'.encode())
        match = re.fullmatch(r'Bearer ([0-9]{1,12})\.([0-9]{1,8})\.([a-f0-9]{64})', header)
        if not match:
            return False
        expires, size, signature = match.groups()
        if size != length or not 0 < int(expires) - time.time() <= 125:
            return False
        expected = hmac.new(KEY.encode(), f'{expires}:{size}:{origin}'.encode(), 'sha256').hexdigest()
        return hmac.compare_digest(signature, expected)

    def do_POST(self):
        self.connection.settimeout(25)
        if self.path != '/pptx/pdf':
            return self.error(404, 'Not found.')
        length = self.headers.get('Content-Length', '')
        if not re.fullmatch(r'[0-9]{1,8}', length) or not 0 < int(length) <= LIMIT:
            return self.error(413, 'Upload a PPTX up to 15 MiB.')
        if not self.authorized(length):
            return self.error(401, 'Unauthorized or expired upload ticket.')
        if not SLOTS.acquire(blocking=False):
            return self.error(503, 'The converter is busy.')
        try:
            payload = self.rfile.read(int(length))
            pages = slide_count(payload)
            if pages > 100:
                return self.error(422, 'PowerPoint files are limited to 100 slides.')
            with tempfile.TemporaryDirectory(prefix='mia-pptx-') as tmp:
                directory = Path(tmp)
                source = directory / 'input.pptx'
                source.write_bytes(payload)
                export = 'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}'
                subprocess.run(
                    [os.environ.get('SOFFICE_BIN', 'soffice'), '-env:UserInstallation=' + (directory / 'profile').as_uri(),
                     '--headless', '--norestore', '--convert-to', export, '--outdir', tmp, str(source)],
                    timeout=70, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                output = directory / 'input.pdf'
                if not output.is_file() or output.stat().st_size > MAX_PDF:
                    return self.error(422, 'PowerPoint could not be rendered within the output limit.')
                pdf = output.read_bytes()
                if not pdf.startswith(b'%PDF-'):
                    return self.error(422, 'The renderer did not return a PDF.')
            self.respond(200, pdf, 'application/pdf', pages)
        except ValueError as exc:
            self.error(422, str(exc))
        except (TimeoutError, subprocess.TimeoutExpired):
            self.error(504, 'Conversion took too long.')
        except (OSError, subprocess.CalledProcessError):
            self.error(502, 'The conversion service could not finish.')
        finally:
            SLOTS.release()


if __name__ == '__main__':
    if not KEY or not shutil.which(os.environ.get('SOFFICE_BIN', 'soffice')):
        raise SystemExit('Set OFFICE_CONVERTER_TOKEN and install LibreOffice Impress.')
    ThreadingHTTPServer((os.getenv('OFFICE_BIND', '127.0.0.1'), int(os.getenv('OFFICE_PORT', '8791'))), Handler).serve_forever()
