---
impacto: nada_mudou
secao: corrigido
titulo: Instalação nova usa o WAHA 2026.11.1, que volta a mostrar o QR Code
---

Com o WAHA 2026.7.2, o padrão até aqui, a conexão de um número novo por QR Code ficava parada em "Conectando…" e o QR nunca aparecia. A 2026.11.1, a mesma versão que o projeto original adotou (#5548), passa a ser o padrão do compose e do instalador. Quem já instalou não muda nada sozinho: o instalador grava a imagem do WAHA no `.env`, e esse valor continua valendo depois da atualização. Para trocar, mude `WAHA_IMAGE` no `.env` para `devlikeapro/waha:latest-2026.11.1` e recrie só o contêiner do WAHA; as sessões ficam no mesmo volume, e se algum número pedir o QR Code de novo, basta ler o QR.
