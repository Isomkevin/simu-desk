# Simu Desk speech-to-text for Kinyarwanda and other languages hosted APIs miss (Meta Omnilingual ASR, Apache 2.0).
# Needs an NVIDIA GPU. Build: docker compose --profile speech-gpu up -d speech-asr
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime
RUN apt-get update && apt-get install -y --no-install-recommends libsndfile1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .
ENV PORT=8010 OMNI_MODEL=omniASR_LLM_1B_v2
EXPOSE 8010
HEALTHCHECK --interval=30s --timeout=3s --start-period=600s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8010/health',timeout=2)"
CMD ["python", "-u", "server.py"]
