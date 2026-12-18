FROM gosom/google-maps-scraper:v1.18.1
USER root
RUN apt-get update && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/* && useradd -m collector \
    && chown -R collector:collector /opt/browsers /opt/ms-playwright-go
COPY worker/run.py /srv/run.py
ENV MAPS_BIN=/usr/bin/google-maps-scraper
USER collector
WORKDIR /home/collector
ENTRYPOINT ["python3", "-u", "/srv/run.py"]
