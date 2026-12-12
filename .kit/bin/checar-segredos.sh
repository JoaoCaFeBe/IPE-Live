#!/bin/bash
# checar-segredos.sh — procura segredo nas linhas ADICIONADAS de commits (kit mínimo).
#
# Uso:
#   .kit/bin/checar-segredos.sh <commit>...        confere os commits dados
#   .kit/bin/checar-segredos.sh -                  lê os commits do stdin (um por linha)
#   .kit/bin/checar-segredos.sh --nao-enviados     confere os commits que nenhum remoto tem
#
# Saída: 0 = limpo; 1 = achou (lista commit, arquivo e o tipo, nunca o valor); 2 = uso errado
# ou erro do git (falha fechada: na dúvida, o envio para).
# Isenção: .kit/segredo-isento.txt, um glob de caminho por linha (# comenta). Use só para
# arquivo de exemplo ou teste, nunca para segredo de verdade.
set -uo pipefail
RAIZ=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "checar-segredos: fora de um repositório git" >&2; exit 2; }
ISENTO="$RAIZ/.kit/segredo-isento.txt"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/kit-segredos.XXXXXX") || exit 2
trap 'rm -rf "$TMP"' EXIT

# tipo<TAB>regex estendida (grep -E), aplicada só ao CONTEÚDO da linha adicionada. Formatos com
# prefixo próprio e fronteira à esquerda: quase sem falso positivo. A última pega atribuição com
# nome de segredo (sem diferenciar maiúsculas) e valor literal: entre aspas com 16+ caracteres
# ou solto com 24+, mesmo com comentário depois (FOO_TOKEN=abc... # prod). Valor lido do ambiente não casa.
PADROES=''
IFS= read -r -d '' PADROES <<'FIM_PADROES'
chave privada	-----BEGIN ([A-Z]+ )?PRIVATE KEY-----
chave AWS	(^|[^A-Z0-9])AKIA[0-9A-Z]{16}([^A-Z0-9]|$)
token GitHub	(^|[^A-Za-z0-9_])(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})
chave Anthropic	(^|[^A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}
chave OpenAI	(^|[^A-Za-z0-9_-])sk-(proj-)?[A-Za-z0-9_-]{40,}
token Slack	(^|[^A-Za-z0-9_-])xox[abprs]-[A-Za-z0-9-]{10,}
chave Google	(^|[^A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}
chave do cérebro MCP	(^|[^A-Za-z0-9_-])cmcp_[A-Za-z0-9_-]{30,}
token Telegram	(^|[^0-9])[0-9]{8,10}:AA[A-Za-z0-9_-]{33}
atribuição de segredo	(^|[^a-z0-9_-])[a-z0-9_-]*(token|secret|password|passwd|pwd|api[_-]?key|private[_-]?key|access[_-]?key)[a-z0-9_-]*["'`]?[[:space:]]*(:|=|:=|=>)[[:space:]]*(["'`][^"'`[:space:]|:,$/{%][^"'`[:space:]|:,]{15,}["'`]|[a-z0-9_+=-][a-z0-9_+=/-]{23,})
FIM_PADROES

isento() {  # $1 caminho
    [ -f "$ISENTO" ] || return 1
    local g
    while IFS= read -r g || [ -n "$g" ]; do
        case "$g" in ''|'#'*) continue ;; esac
        # shellcheck disable=SC2254
        case "$1" in $g) return 0 ;; esac
    done < "$ISENTO"
    return 1
}

arquivo_proibido() {  # $1 caminho → tipo, se o próprio arquivo é segredo
    local b="${1##*/}"
    case "$b" in
        *.example|*.sample|*.exemplo|*.dist|*.template|*.example.*|*.sample.*) return 1 ;;
        .env|.env.*) echo "arquivo .env" ;;
        id_rsa|id_dsa|id_ecdsa|id_ed25519) echo "chave SSH" ;;
        *.p12|*.pfx|*.jks|*.keystore) echo "arquivo de chave/certificado" ;;
        credentials.json|service-account*.json) echo "arquivo de credencial" ;;
        *) return 1 ;;
    esac
}

conferir_commit() {  # $1 sha → imprime achados "sha8  arquivo  (tipo)"
    local c="$1" f tipo t re
    git diff-tree --root -m --first-parent --no-commit-id --name-only -r -z --diff-filter=d "$c" > "$TMP/nomes" || return 2
    while IFS= read -r -d '' f; do
        if tipo=$(arquivo_proibido "$f") && ! isento "$f"; then echo "  ${c:0:8}  $f  ($tipo)"; fi
    done < "$TMP/nomes"
    # Linhas adicionadas como "arquivo<TAB>conteúdo". Plumbing com prefixos fixos: não depende
    # de diff.noprefix, textconv nem de nome com acento ou espaço.
    git -c core.quotePath=false diff-tree -p --root -m --first-parent -r -U0 --text --no-color --no-ext-diff --no-textconv \
        --src-prefix=a/ --dst-prefix=b/ --diff-filter=d "$c" > "$TMP/diff" || return 2
    awk '
        /^diff --git / { cab = 1; f = ""; next }
        cab && /^\+\+\+ / {
            n = substr($0, 5); sub(/\t$/, "", n)
            if (n == "/dev/null") { f = "" }
            else {
                if (substr(n, 1, 1) == "\"") { n = substr(n, 2); sub(/"$/, "", n) }
                if (substr(n, 1, 2) == "b/") n = substr(n, 3)
                f = n
            }
            next
        }
        /^@@/ { cab = 0; next }
        !cab && f != "" && /^\+/ { print f "\t" substr($0, 2) }
    ' "$TMP/diff" > "$TMP/linhas" || return 2
    [ -s "$TMP/linhas" ] || return 0
    cut -f1 "$TMP/linhas" > "$TMP/arquivos"; cut -f2- "$TMP/linhas" > "$TMP/conteudo"
    while IFS='	' read -r t re; do
        [ -n "$re" ] || continue
        case "$t" in "atribuição de segredo") op=-i ;; *) op= ;; esac
        LC_ALL=C grep -a -n -E $op -- "$re" "$TMP/conteudo" > "$TMP/casou"; [ $? -le 1 ] || return 2
        cut -d: -f1 "$TMP/casou" | awk 'NR == FNR { q[$1] = 1; next } (FNR in q)' - "$TMP/arquivos" \
            | sort -u | while IFS= read -r f; do
            isento "$f" || echo "  ${c:0:8}  $f  ($t)"
        done
    done <<EOP
$PADROES
EOP
    return 0
}

[ $# -ge 1 ] || { sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
case "$1" in
    --nao-enviados) git rev-list HEAD --not --remotes > "$TMP/commits" || exit 2 ;;
    -) cat > "$TMP/commits" ;;
    *) printf '%s\n' "$@" > "$TMP/commits" ;;
esac
: > "$TMP/achados"
while IFS= read -r c; do
    [ -n "$c" ] || continue
    git cat-file -e "$c^{commit}" 2>/dev/null || { echo "checar-segredos: commit desconhecido: $c" >&2; exit 2; }
    conferir_commit "$c" >> "$TMP/achados" || { echo "checar-segredos: o git falhou ao ler $c; envio recusado por segurança" >&2; exit 2; }
done < "$TMP/commits"
if [ -s "$TMP/achados" ]; then
    {
        echo "SEGREDO ENCONTRADO (o valor não é mostrado):"
        sort -u "$TMP/achados"
        echo "Tire o segredo do histórico antes de enviar (git reset/rebase na sua branch) e troque a"
        echo "credencial se ela já saiu da máquina. Arquivo de exemplo ou teste: .kit/segredo-isento.txt."
    } >&2
    exit 1
fi
exit 0
