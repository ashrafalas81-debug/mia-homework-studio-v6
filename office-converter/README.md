# PowerPoint conversion service

Install LibreOffice Impress and run `python3 office-converter/server.py`, or build the Dockerfile from the `office-converter` directory. Configure a shared secret with `OFFICE_CONVERTER_TOKEN` on both the app and the renderer. Set `OFFICE_CONVERTER_URL` on the app to the private renderer origin, for example `http://127.0.0.1:8791` for a local install.

Keep the renderer private, with no access to application secrets or persistent mounts and with outbound network access blocked. The renderer accepts PPTX up to 15 MiB and 100 slides. A reverse proxy or app host may impose a lower upload or response limit. Install the fonts the decks use to minimize substitutions.

PDF is rendered using Impress. Word can preserve the slide appearance as a full-page image, or extract editable text from the rendered PDF without OCR. These conversions use no AI credits.
