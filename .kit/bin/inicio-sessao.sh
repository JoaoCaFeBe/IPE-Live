#!/bin/bash
# inicio-sessao.sh — gancho SessionStart do kit mínimo (Claude Code; outros agentes podem
# rodar à mão). Imprime um resumo curto para o agente e liga o pre-push do kit. Nunca falha
# a sessão: sai sempre 0.
#   1. liga core.hooksPath em .kit/hooks se estiver vazio (avisa se apontar para outro lugar);
#   2. confere o kit contra .kit/HASHES (avisa se alguém mexeu);
#   3. diz a que cérebro o projeto pertence (.kit/bin/cerebro) e como achar as memórias dele.
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ" 2>/dev/null || exit 0
avisos=()

# 1. pre-push (só no repositório do próprio projeto; nunca desliga ganchos que já existem)
topo=$(git rev-parse --show-toplevel 2>/dev/null)
if [ -n "$topo" ] && [ "$(cd "$topo" && pwd -P)" = "$(pwd -P)" ]; then
    hp=$(git config --get core.hooksPath 2>/dev/null)
    if [ -z "$hp" ]; then
        dir=$(git rev-parse --git-common-dir 2>/dev/null)/hooks
        proprios=$(ls "$dir" 2>/dev/null | grep -v '\.sample$' | tr '\n' ' ')
        if [ -n "$proprios" ]; then
            avisos+=("o projeto já tem ganchos em .git/hooks ($proprios); o pre-push do kit NÃO foi ligado para não desligá-los. Avise o dono.")
        else
            git config core.hooksPath .kit/hooks 2>/dev/null && avisos+=("pre-push do kit ligado (core.hooksPath=.kit/hooks).")
        fi
    elif [ "$hp" != ".kit/hooks" ]; then
        avisos+=("core.hooksPath aponta para \"$hp\": o pre-push do kit (segredos) NÃO está ativo. Não troque sozinho; avise o dono.")
    fi
fi

# 2. integridade do kit
soma=""
if command -v shasum >/dev/null 2>&1; then soma="shasum -a 256"; elif command -v sha256sum >/dev/null 2>&1; then soma="sha256sum"; fi
if [ -f .kit/HASHES ] && [ -n "$soma" ]; then
    alterados=$(while read -r h arq; do
        [ -n "$arq" ] || continue
        [ -f "$arq" ] && [ "$($soma "$arq" | cut -d' ' -f1)" = "$h" ] || echo "$arq"
    done < .kit/HASHES)
    [ -z "$alterados" ] || avisos+=("kit alterado neste projeto ($(echo $alterados)). O kit se muda no repositório do kit, não aqui.")
fi

# 3. cérebro
projeto=""
if [ -f .project/cerebro.json ]; then
    projeto=$(tr '\n' ' ' < .project/cerebro.json | grep -oE '"projeto"[[:space:]]*:[[:space:]]*"[^"]*"' | head -1 | sed 's/.*"\([^"]*\)"$/\1/')
fi
[ -n "$projeto" ] || projeto=$(basename "$RAIZ")
id=$(.kit/bin/cerebro id 2>/dev/null)
conf=$(.kit/bin/cerebro conferir 2>&1); rc=$?
case "$rc" in
    0) estado="gravar memória aqui pode (conferido)." ;;
    2) estado="o cérebro não está nesta máquina: leia e grave pelo MCP do cérebro, se houver." ;;
    3) estado="projeto sem .project/cerebro.json: não grave memória até declarar." ;;
    *) estado="NÃO grave memória: $conf" ;;
esac

echo "Kit mínimo $(cat .kit/VERSAO 2>/dev/null || echo '?') — projeto \"$projeto\"."
if [ -f CLAUDE.md ]; then
    echo "- Instruções: AGENTS.md (todos os agentes) e .project/INSTRUCOES.md (deste projeto)."
else
    echo "- Instruções: este projeto não tem CLAUDE.md; LEIA o AGENTS.md inteiro agora (governança única) e o .project/INSTRUCOES.md."
fi
echo "- Cérebro: \"${id:-não declarado}\"; $estado"
echo "- Memórias: antes de agir num assunto, buscar_memoria(consulta, escopo=\"projeto/$projeto\") e ler_memoria; grave aprendizado durável com registrar_memoria."
echo "- Segredos: o pre-push recusa commit com chave, token ou .env. Nunca use --no-verify."
for a in ${avisos[@]+"${avisos[@]}"}; do echo "- AVISO: $a"; done
exit 0
