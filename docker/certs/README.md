# Extra certificates for the Docker build

Empty for almost everybody. When an antivirus or a company proxy inspects HTTPS, the build stops with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`: your system trusts the certificate of that program, the container does not. Put the certificate here as a `.pem` file (text, with `BEGIN CERTIFICATE`) and run `docker compose up --build`. The files are in `.gitignore`.

The README of the game has the [PowerShell command](../../README.md#the-build-stops-with-a-certificate-error) that exports the certificates Windows trusts.
