FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-impress fonts-dejavu-core fonts-liberation fonts-noto-core && rm -rf /var/lib/apt/lists/*
WORKDIR /service
COPY server.py .
USER 65534:65534
ENV OFFICE_BIND=0.0.0.0
EXPOSE 8791
CMD ["python", "server.py"]
