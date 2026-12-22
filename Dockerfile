# Canlı ortam imajı: arayüz derlenir, API ile aynı adresten sunulur.
FROM node:22-slim AS frontend
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build
# Arayüzdeki yerel API adresi, sitenin kendi adresindeki /api yapılır
RUN find dist -name "*.js" -exec sed -i 's#http://localhost:5000/api#/api#g' {} + \
    && ! grep -rq "localhost:5000" dist

FROM python:3.12-slim
# PDF bilette Türkçe karakterler için
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
COPY concurrency/requirements.txt concurrency/requirements.txt
COPY ticket_pdf/requirements.txt ticket_pdf/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ backend/
COPY concurrency/ concurrency/
COPY ticket_pdf/ ticket_pdf/
COPY database/ database/
COPY --from=frontend /app/dist frontend/dist
ENV PYTHONUNBUFFERED=1
CMD ["python", "-m", "backend.serve"]
