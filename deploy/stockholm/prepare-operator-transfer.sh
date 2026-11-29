#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# -ne 3 ]]; then
  printf 'Usage: %s EXISTING_OPERATOR_JSON STOCKHOLM_RSA_PUBLIC_PEM OUTPUT_CIPHERTEXT\n' "$0" >&2
  exit 2
fi

operator=$1
public_key=$2
output=$3
expected=UAEngDfn4nHQZhKj2QXRmf58WLxqnAM8F3CkKCaHhJn

[[ -f "$operator" && -f "$public_key" && ! -e "$output" && ! -L "$output" ]] || {
  printf 'Supply both input files and a fresh ciphertext path.\n' >&2
  exit 1
}
actual=$(solana-keygen pubkey "$operator" 2>/dev/null) || {
  printf 'The existing operator keypair could not be read.\n' >&2
  exit 1
}
[[ "$actual" == "$expected" ]] || {
  printf 'The supplied operator keypair does not match the approved Devnet address.\n' >&2
  exit 1
}

public_info=$(openssl rsa -pubin -in "$public_key" -text -noout 2>/dev/null) || {
  printf 'Supply the approved Stockholm RSA public key in PEM format.\n' >&2
  exit 1
}
[[ "$public_info" =~ Public-Key:\ \(([0-9]+)\ bit\) ]] || {
  printf 'OpenSSL could not identify the RSA modulus size.\n' >&2
  exit 1
}
capacity=$(( (BASH_REMATCH[1] + 7) / 8 - 66 ))
size=$(wc -c < "$operator")
(( size <= capacity )) || {
  printf 'The approved key is too small for this JSON with direct RSA-OAEP SHA-256. Supply a larger approved RSA key.\n' >&2
  exit 1
}

temporary=$(mktemp "$(dirname -- "$output")/.agus-operator-ciphertext.XXXXXXXX")
trap 'rm -f -- "$temporary"' EXIT
openssl pkeyutl -encrypt -pubin -inkey "$public_key" \
  -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 \
  -in "$operator" -out "$temporary"
(
  set -o noclobber
  cat "$temporary" > "$output"
)
printf 'Verified Devnet operator %s\n' "$expected"
sha256sum -- "$output"
