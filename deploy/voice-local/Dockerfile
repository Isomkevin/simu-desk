# Simu Desk self-hosted voice brain (a thin service; the GPU work happens in speaches and Ollama).
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .
RUN useradd -r -u 10001 voice
USER voice
ENV PORT=8765
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request,os;urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8765\")}/health',timeout=2)"
CMD ["python", "-u", "server.py"]
