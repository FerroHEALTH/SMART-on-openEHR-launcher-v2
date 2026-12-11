#!/usr/bin/env bash
# SPDX-FileCopyrightText: Cadasto B.V.
# SPDX-License-Identifier: Apache-2.0
# .claude/hooks/block_dangerous.sh
#
# Claude Code PreToolUse hook (matcher: Bash). Blocks destructive commands:
#   - a recursive forced delete (delete specific files, use git rm, or work
#     under /tmp)
#   - a force push whose destination is main or master, and a force push to
#     a branch that is not a conventional-type branch (feat/, fix/, ...)
#   - deletion of LICENSE or CLAUDE.md (the licence and the working discipline)
#
# The force-push rule parses the command line: it splits it into simple
# commands, reads each `git push` for its options, refspecs and current
# branch, and never matches text inside another command's arguments. When it
# cannot tell where a push goes, it refuses and says why.
#
# Usage:
#   .claude/hooks/block_dangerous.sh < tool-call.json
#   .claude/hooks/block_dangerous.sh --self-test
#
# Reads the tool-call JSON on stdin. Exit 2 blocks; exit 0 allows. Runs on
# bash 3.2 (macOS /bin/bash) and later.

set -euo pipefail
export LC_ALL=C

# Any unexpected failure of the hook blocks the command, because exit codes
# other than 2 let it through.
# shellcheck disable=SC2329 # invoked by the EXIT trap
on_exit() {
  local rc=$?
  if ((rc != 0 && rc != 2)); then
    echo "BLOCKED: block_dangerous hook failed (exit $rc) while reading this command, so it refuses it." >&2
    exit 2
  fi
}

readonly CONVENTIONAL='^(feat|fix|chore|docs|refactor|perf|test|ci|build|release)/.+'
readonly SHELLS=' bash sh zsh dash ksh mksh fish '
# Git subcommands that are known not to be a push, so an unknown one is
# looked up as an alias.
readonly GIT_BUILTINS=' add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore checkout cherry cherry-pick citool clean clone commit config count-objects credential describe diff difftool fetch for-each-ref format-patch fsck gc grep gui hash-object help init log ls-files ls-remote ls-tree maintenance merge merge-base mergetool mv name-rev notes prune pull range-diff rebase reflog remote repack replace request-pull reset restore rev-list rev-parse revert rm send-email shortlog show show-branch show-ref sparse-checkout stash status submodule switch symbolic-ref tag update-index update-ref var verify-commit version whatchanged worktree lfs '
# The long options of `git push`; git accepts any unique prefix of them.
readonly PUSH_LONG='all branches prune mirror dry-run porcelain delete tags follow-tags signed atomic push-option receive-pack exec force-with-lease force-if-includes force repo set-upstream thin quiet verbose progress recurse-submodules verify ipv4 ipv6'

block_main() {
  echo "BLOCKED: force-push touching main or master is forbidden (CLAUDE.md hard rule): $1." >&2
  exit 2
}

block_bare() {
  echo "BLOCKED: bare force-push refused ($1). Force-push (prefer --force-with-lease) only a conventional-type branch (feat/, fix/, chore/, docs/, refactor/, perf/, test/, ci/, build/, release/)." >&2
  exit 2
}

fail_closed() {
  echo "BLOCKED: block_dangerous cannot tell whether this git push force-pushes main or master ($1), so it refuses it. Write the push with literal arguments and an explicit refspec, for example 'git push --force-with-lease origin feat/my-branch'." >&2
  exit 2
}

# ── Tokenizer ────────────────────────────────────────────────────────────────
# tokenize <text> fills TOK (values), TKIND (w word, o separator, r redirection),
# TQ (1 when any part was quoted) and TD (1 when the word holds an expansion),
# SUBS (the text of every command substitution, for a separate pass), and
# HD_OP/HD_BODY (each here-document body with the index of its `<<` token).
TOK=() TKIND=() TQ=() TD=() SUBS=() HD_OP=() HD_BODY=() PARSE_ERR=""

_flush() {
  if ((have)); then
    if ((bopen)) && [[ "$w" != "{" ]]; then d=1; fi
    if ((hd_want)); then
      hd_delim+=("$w") hd_strip+=("$hd_want_strip") hd_opi+=("$hd_want_op")
      hd_want=0
    fi
    TOK+=("$w") TKIND+=(w) TQ+=("$q") TD+=("$d")
  fi
  w="" have=0 q=0 d=0 bopen=0
}

_op() {
  _flush
  TOK+=("$1") TKIND+=("$2") TQ+=(0) TD+=(0)
}

# Moves i past the closing `)` of a `$(`, `<(` or `>(` that starts at i and
# queues its content; sets PARSE_ERR when the parenthesis never closes.
_subst() {
  local start=$i depth=1 ch
  while ((i < n)); do
    ch=${s:i:1}
    case "$ch" in
      \\) i=$((i + 2)); continue ;;
      \') i=$((i + 1)); while ((i < n)) && [[ "${s:i:1}" != "'" ]]; do i=$((i + 1)); done ;;
      \") i=$((i + 1)); while ((i < n)) && [[ "${s:i:1}" != '"' ]]; do
          [[ "${s:i:1}" == "\\" ]] && i=$((i + 1))
          i=$((i + 1))
        done ;;
      \() depth=$((depth + 1)) ;;
      \)) depth=$((depth - 1))
        if ((depth == 0)); then
          SUBS+=("${s:start:i-start}")
          i=$((i + 1))
          return 0
        fi ;;
    esac
    i=$((i + 1))
  done
  PARSE_ERR="an unterminated command substitution"
}

# Moves i past the closing backtick of a substitution whose content starts at
# i and queues the content.
_backtick() {
  local start=$i
  while ((i < n)) && [[ "${s:i:1}" != '`' ]]; do
    [[ "${s:i:1}" == "\\" ]] && i=$((i + 1))
    i=$((i + 1))
  done
  if ((i >= n)); then PARSE_ERR="an unterminated backtick substitution"; return 0; fi
  SUBS+=("${s:start:i-start}")
  i=$((i + 1))
}

# Handles a `$` at i (inside or outside double quotes): a substitution is
# queued, anything else marks the word as holding an expansion.
_dollar() {
  local nx=${s:i+1:1} start depth
  d=1
  if [[ "$nx" == "(" ]]; then
    i=$((i + 2)); _subst
  elif [[ "$nx" == "{" ]]; then
    i=$((i + 2)); start=$i depth=1
    while ((i < n && depth > 0)); do
      case "${s:i:1}" in
        \{) depth=$((depth + 1)) ;;
        \}) depth=$((depth - 1)) ;;
      esac
      i=$((i + 1))
    done
    if ((depth > 0)); then PARSE_ERR="an unterminated parameter expansion"; return 0; fi
    SUBS+=("${s:start:i-start-1}")
  else
    w+='$' have=1 i=$((i + 1))
  fi
}

# Reads the here-document bodies that start after the newline at i.
_heredocs() {
  local k line end body strip
  for k in "${!hd_delim[@]}"; do
    body="" strip=${hd_strip[k]}
    while :; do
      if ((i >= n)); then PARSE_ERR="an unterminated here-document"; return 0; fi
      end=$i
      while ((end < n)) && [[ "${s:end:1}" != $'\n' ]]; do end=$((end + 1)); done
      line=${s:i:end-i}
      i=$((end + 1))
      if ((strip)); then
        while [[ "$line" == $'\t'* ]]; do line=${line#$'\t'}; done
      fi
      [[ "$line" == "${hd_delim[k]}" ]] && break
      body+="$line"$'\n'
    done
    HD_OP+=("${hd_opi[k]}") HD_BODY+=("$body")
  done
  hd_delim=() hd_strip=() hd_opi=()
}

tokenize() {
  local s=$1
  local n=${#s} i=0 c w="" have=0 q=0 d=0 bopen=0
  local hd_want=0 hd_want_strip=0 hd_want_op=0
  local -a hd_delim=() hd_strip=() hd_opi=()
  TOK=() TKIND=() TQ=() TD=() SUBS=() HD_OP=() HD_BODY=() PARSE_ERR=""
  while ((i < n)) && [[ -z "$PARSE_ERR" ]]; do
    c=${s:i:1}
    case "$c" in
      ' ' | $'\t') _flush; i=$((i + 1)) ;;
      $'\n')
        _op $'\n' o
        i=$((i + 1))
        ((${#hd_delim[@]} == 0)) || _heredocs
        ;;
      \\)
        if [[ "${s:i+1:1}" == $'\n' ]]; then i=$((i + 2)); continue; fi
        w+=${s:i+1:1} have=1 q=1 i=$((i + 2)) ;;
      \')
        i=$((i + 1)); have=1 q=1
        while ((i < n)) && [[ "${s:i:1}" != "'" ]]; do w+=${s:i:1}; i=$((i + 1)); done
        ((i < n)) || PARSE_ERR="an unterminated single quote"
        i=$((i + 1)) ;;
      \")
        i=$((i + 1)); have=1 q=1
        while ((i < n)) && [[ -z "$PARSE_ERR" ]]; do
          c=${s:i:1}
          case "$c" in
            \") break ;;
            \\)
              case "${s:i+1:1}" in
                '$' | '`' | '"' | \\) w+=${s:i+1:1} ;;
                $'\n') ;;
                *) w+="\\${s:i+1:1}" ;;
              esac
              i=$((i + 2)) ;;
            '$') _dollar ;;
            '`') d=1; i=$((i + 1)); _backtick ;;
            *) w+=$c; i=$((i + 1)) ;;
          esac
        done
        ((i < n)) || [[ -n "$PARSE_ERR" ]] || PARSE_ERR="an unterminated double quote"
        i=$((i + 1)) ;;
      '$') _dollar ;;
      '`') have=1 d=1; i=$((i + 1)); _backtick ;;
      '#')
        if ((have)); then w+=$c; i=$((i + 1)); continue; fi
        while ((i < n)) && [[ "${s:i:1}" != $'\n' ]]; do i=$((i + 1)); done ;;
      ';') _op ';' o; i=$((i + 1)) ;;
      '(' | ')') _op "$c" o; i=$((i + 1)) ;;
      '&')
        case "${s:i+1:1}" in
          '&') _op '&&' o; i=$((i + 2)) ;;
          '>') _op '&>' r; i=$((i + 2)); [[ "${s:i:1}" == '>' ]] && i=$((i + 1)) ;;
          *) _op '&' o; i=$((i + 1)) ;;
        esac ;;
      '|')
        case "${s:i+1:1}" in
          '|') _op '||' o; i=$((i + 2)) ;;
          '&') _op '|' o; i=$((i + 2)) ;;
          *) _op '|' o; i=$((i + 1)) ;;
        esac ;;
      '<' | '>')
        # A word of digits right before the operator is a file descriptor.
        if ((have)) && ((q == 0)) && [[ "$w" =~ ^[0-9]+$ ]]; then w="" have=0; fi
        if [[ "${s:i+1:1}" == "(" ]]; then
          _flush; i=$((i + 2)); _subst; continue
        fi
        if [[ "$c" == '<' && "${s:i+1:1}" == '<' && "${s:i+2:1}" != '<' ]]; then
          _op '<<' r
          hd_want=1 hd_want_op=$((${#TOK[@]} - 1)) hd_want_strip=0 i=$((i + 2))
          if [[ "${s:i:1}" == '-' ]]; then hd_want_strip=1; i=$((i + 1)); fi
          continue
        fi
        _op "$c" r; i=$((i + 1))
        while [[ "${s:i:1}" == [\<\>\&\|] ]]; do i=$((i + 1)); done ;;
      '{') have=1 bopen=1 w+=$c; i=$((i + 1)) ;;
      *) w+=$c have=1; i=$((i + 1)) ;;
    esac
  done
  [[ -n "$PARSE_ERR" ]] || _flush
}

# ── The push check ───────────────────────────────────────────────────────────

# True when a destination ref is main or master, or a pattern that can match
# them.
is_protected() {
  local r=${1#refs/heads/}
  r=${r#heads/}
  [[ "$r" == main || "$r" == master || "$r" == *'*'* ]]
}

# Prints the branch HEAD names in the repository the push runs in.
current_branch() {
  local out
  [[ -n "$G_DIR" ]] || fail_closed "the working directory is unknown after a cd this hook cannot follow"
  if ! out=$(git -C "$G_DIR" ${G_CTX[@]+"${G_CTX[@]}"} symbolic-ref --short -q HEAD 2>/dev/null); then
    fail_closed "HEAD in '$G_DIR' is detached or not a git repository"
  fi
  printf '%s' "$out"
}

# Resolves one `git push --foo[=bar]` long option to its full name, or prints
# nothing when it matches none or more than one.
resolve_long() {
  local want=$1 opt hit="" count=0
  for opt in $PUSH_LONG; do
    if [[ "$opt" == "$want" ]]; then printf '%s' "$opt"; return 0; fi
    if [[ "$opt" == "$want"* ]]; then hit=$opt count=$((count + 1)); fi
  done
  ((count == 1)) && printf '%s' "$hit"
  return 0
}

# check_push <words...>: the arguments after `push`, with P_DYN holding each
# word's expansion flag.
check_push() {
  local force=0 mirror=0 all=0 prune=0 delete=0 ends=0 a name neg full k j ch
  local -a pos=()
  for ((k = 0; k < $#; k++)); do
    a=${P_ARGS[k]}
    if ((P_DYN[k])); then fail_closed "the argument '$a' holds a shell expansion"; fi
    if ((ends)) || [[ "$a" != -* || "$a" == - ]]; then pos+=("$a"); continue; fi
    if [[ "$a" == -- ]]; then ends=1; continue; fi
    if [[ "$a" == --* ]]; then
      name=${a#--} name=${name%%=*} neg=0
      full=$(resolve_long "$name")
      if [[ -z "$full" && "$name" == no-* ]]; then full=$(resolve_long "${name#no-}"); neg=1; fi
      [[ -n "$full" ]] || fail_closed "the option '$a' is unknown or ambiguous"
      case "$full" in
        force | force-with-lease) if ((neg)); then force=0; else force=1; fi ;;
        mirror) mirror=$((1 - neg)) ;;
        all | branches) all=$((1 - neg)) ;;
        prune) prune=$((1 - neg)) ;;
        delete) delete=$((1 - neg)) ;;
        repo | push-option | receive-pack | exec | recurse-submodules)
          if [[ "$a" != *=* ]] && ((!neg)); then k=$((k + 1)); fi ;;
      esac
      continue
    fi
    for ((j = 1; j < ${#a}; j++)); do
      ch=${a:j:1}
      case "$ch" in
        f) force=1 ;;
        d) delete=1 ;;
        v | q | n | u | 4 | 6) ;;
        o) if ((j == ${#a} - 1)); then k=$((k + 1)); fi; break ;;
        *) fail_closed "the option '$a' is unknown" ;;
      esac
    done
  done

  ((mirror)) && block_main "--mirror force-updates every ref"
  if ((all)) && ((force || prune)); then block_main "--all with --force or --prune rewrites every branch"; fi

  local plus src dst r branch pushdefault
  if ((${#pos[@]} > 1)); then
    for r in "${pos[@]:1}"; do
      plus=0
      if [[ "$r" == +* ]]; then plus=1 r=${r#+}; fi
      if [[ "$r" == *:* ]]; then
        src=${r%%:*} dst=${r#*:}
        [[ -n "$dst" ]] || dst=$src
      else
        src=$r dst=$r
      fi
      if [[ "$dst" == HEAD || "$dst" == @ ]]; then dst=$(current_branch); fi
      if ((delete)) || [[ -z "$src" ]]; then
        is_protected "$dst" && block_main "the push deletes '$dst'"
        continue
      fi
      if ((prune)) && [[ "$dst" == *'*'* ]]; then block_main "--prune with the pattern '$dst'"; fi
      if ((force || plus)); then
        is_protected "$dst" && block_main "the refspec '$r' updates '$dst'"
        [[ "$dst" =~ $CONVENTIONAL ]] || block_bare "the refspec '$r' updates '${dst#refs/heads/}'"
      fi
    done
    return 0
  fi

  ((all)) && return 0
  ((force || prune)) || return 0
  ((!G_RISKY)) || fail_closed "git options or GIT_ variables on the line can change where the push goes"
  branch=$(current_branch)
  is_protected "$branch" && block_main "the current branch is '$branch'"
  if git -C "$G_DIR" ${G_CTX[@]+"${G_CTX[@]}"} config --get-regexp '^remote\..*\.(push|mirror)$' >/dev/null 2>&1; then
    fail_closed "a remote.*.push or remote.*.mirror setting decides the destination"
  fi
  ((!prune)) || fail_closed "--prune without a refspec deletes by the configured refspecs"
  pushdefault=$(git -C "$G_DIR" ${G_CTX[@]+"${G_CTX[@]}"} config --get push.default 2>/dev/null || true)
  case "$pushdefault" in
    '' | simple | current) dst=$branch ;;
    upstream | tracking)
      dst=$(git -C "$G_DIR" ${G_CTX[@]+"${G_CTX[@]}"} config --get "branch.$branch.merge" 2>/dev/null || true)
      dst=${dst#refs/heads/}
      [[ -n "$dst" ]] || dst=$branch ;;
    matching) block_main "push.default=matching pushes every branch the remote also has, main included" ;;
    nothing) return 0 ;;
    *) fail_closed "push.default is '$pushdefault'" ;;
  esac
  is_protected "$dst" && block_main "the branch '$branch' pushes to '$dst'"
  [[ "$dst" =~ $CONVENTIONAL ]] || block_bare "the branch '$branch' pushes to '$dst'"
  return 0
}

# check_git <start>: the git simple command in S_W from index start (the word
# after `git`).
check_git() {
  local k=$1 a sub
  G_CTX=() G_RISKY=$S_GITENV G_DIR=$CUR_DIR
  while ((k < ${#S_W[@]})); do
    a=${S_W[k]}
    if ((S_D[k])); then
      [[ " ${S_W[*]:k} " == *push* ]] && fail_closed "the git argument '$a' holds a shell expansion"
      return 0
    fi
    case "$a" in
      -C)
        k=$((k + 1))
        ((S_D[k])) && fail_closed "the git -C directory holds a shell expansion"
        G_CTX+=(-C "${S_W[k]}") ;;
      -c)
        k=$((k + 1))
        case "${S_W[k]}" in alias.* | push.* | remote.* | branch.* | include*) G_RISKY=1 ;; esac
        [[ "${S_W[k]}" == alias.*push* ]] && fail_closed "a git -c alias defines a push"
        ;;
      --git-dir | --work-tree) G_CTX+=("$a" "${S_W[k + 1]}"); k=$((k + 1)) ;;
      --git-dir=* | --work-tree=*) G_CTX+=("$a") ;;
      --namespace | --config-env) G_RISKY=1 k=$((k + 1)) ;;
      --namespace=* | --config-env=*) G_RISKY=1 ;;
      --exec-path | --exec-path=* | --bare | --no-pager | -p | --paginate | -P | --no-replace-objects | \
        --literal-pathspecs | --glob-pathspecs | --noglob-pathspecs | --icase-pathspecs | \
        --no-optional-locks | --no-advice | --no-lazy-fetch) ;;
      -*)
        [[ " ${S_W[*]:k} " == *" push "* ]] && fail_closed "the git option '$a' is unknown to this hook"
        return 0 ;;
      *) break ;;
    esac
    k=$((k + 1))
  done
  ((k < ${#S_W[@]})) || return 0
  sub=${S_W[k]}
  if [[ "$sub" == push ]]; then
    P_ARGS=("${S_W[@]:k+1}") P_DYN=("${S_D[@]:k+1}")
    check_push ${P_ARGS[@]+"${P_ARGS[@]}"}
    return 0
  fi
  if [[ "$GIT_BUILTINS" != *" $sub "* && -n "$G_DIR" ]]; then
    local alias
    alias=$(git -C "$G_DIR" ${G_CTX[@]+"${G_CTX[@]}"} config --get "alias.$sub" 2>/dev/null || true)
    [[ "$alias" == *push* ]] && fail_closed "the git alias '$sub' runs '$alias'"
  fi
  return 0
}

# Follows a `cd` or `pushd` so a later bare `git push` reads the right branch.
follow_cd() {
  local k=$1 target
  while ((k < ${#S_W[@]})) && [[ "${S_W[k]}" == -* && "${S_W[k]}" != - ]]; do k=$((k + 1)); done
  if ((S_SUBSHELL)) || [[ -z "$CUR_DIR" ]]; then CUR_DIR=""; return 0; fi
  if ((k >= ${#S_W[@]})); then CUR_DIR=$HOME; return 0; fi
  target=${S_W[k]}
  if ((S_D[k])) || [[ "$target" == - ]]; then CUR_DIR=""; return 0; fi
  local tilde='~'
  if ((!S_Q[k])) && [[ "$target" == "$tilde" || "$target" == "$tilde/"* ]]; then
    target=$HOME${target#"$tilde"}
  elif ((!S_Q[k])) && [[ "$target" == "$tilde"* ]]; then
    CUR_DIR=""; return 0
  fi
  [[ "$target" == /* ]] || target=$CUR_DIR/$target
  CUR_DIR=$target
}

# Checks the simple command in S_W/S_Q/S_D (with S_HD, its here-document
# bodies) and queues any shell code it carries.
check_simple() {
  local k=0 n=${#S_W[@]} a base j
  S_GITENV=0
  while ((k < n)) && ((!S_Q[k])) && [[ "${S_W[k]}" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; do
    [[ "${S_W[k]}" == GIT_* ]] && S_GITENV=1
    k=$((k + 1))
  done
  while ((k < n)); do
    case "${S_W[k]}" in
      command | builtin | exec | nohup | time | then | do | else | elif | if | while | until | '!' | '{' | '}')
        k=$((k + 1))
        while ((k < n)) && [[ "${S_W[k]}" == -* ]]; do k=$((k + 1)); done ;;
      env)
        k=$((k + 1))
        while ((k < n)); do
          a=${S_W[k]}
          if [[ "$a" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then [[ "$a" == GIT_* ]] && S_GITENV=1
          elif [[ "$a" == -u || "$a" == -S ]]; then k=$((k + 1))
          elif [[ "$a" == -C* ]]; then S_GITENV=1; [[ "$a" == -C ]] && k=$((k + 1))
          elif [[ "$a" != -* ]]; then break
          fi
          k=$((k + 1))
        done ;;
      *) break ;;
    esac
  done
  ((k < n)) || return 0
  a=${S_W[k]} base=${a##*/}
  if ((S_D[k])); then
    [[ " ${S_W[*]:k} " == *push* ]] && fail_closed "the command name '$a' holds a shell expansion"
    return 0
  fi
  case "$base" in
    git) check_git $((k + 1)) ;;
    cd | pushd) follow_cd $((k + 1)) ;;
    popd) CUR_DIR="" ;;
    eval) QUEUE+=("${S_W[*]:k+1}") QDIR+=("$CUR_DIR") ;;
    *)
      if [[ "$SHELLS" == *" $base "* ]]; then
        for ((j = k + 1; j < n; j++)); do
          a=${S_W[j]}
          if [[ "$a" == -*c* && "$a" != --* ]]; then
            ((j + 1 < n)) && QUEUE+=("${S_W[j + 1]}") QDIR+=("$CUR_DIR")
            return 0
          fi
          [[ "$a" == -* ]] || return 0
        done
        if ((${#S_HD[@]} > 0)); then
          for a in "${S_HD[@]}"; do QUEUE+=("$a") QDIR+=("$CUR_DIR"); done
        elif [[ "$WHOLE" == *push* ]]; then
          fail_closed "a shell reads its script from standard input"
        fi
        return 0
      fi
      # Another command that runs git or a shell from its own arguments
      # (xargs, timeout, nice, watch) is not read; a push there fails closed.
      for ((j = k + 1; j < n; j++)); do
        ((S_Q[j])) && continue
        a=${S_W[j]##*/}
        if [[ "$a" == git || "$a" == eval || "$SHELLS" == *" $a "* ]]; then
          [[ " ${S_W[*]:j} " == *push* ]] && fail_closed "'$base' runs a git push this hook cannot read"
        fi
      done ;;
  esac
  return 0
}

# check_text <text> <dir> <depth>: splits the text into simple commands and
# checks each; command substitutions and shell code are checked in turn.
check_text() {
  local text=$1 dir=$2 depth=$3
  ((depth <= 8)) || fail_closed "the command nests shells more than 8 levels deep"
  tokenize "$text"
  [[ -z "$PARSE_ERR" ]] || fail_closed "the command has $PARSE_ERR"
  local -a tok=("${TOK[@]}") kind=("${TKIND[@]}") tq=("${TQ[@]}") td=("${TD[@]}")
  local -a subs=(${SUBS[@]+"${SUBS[@]}"}) hdop=(${HD_OP[@]+"${HD_OP[@]}"}) hdbody=(${HD_BODY[@]+"${HD_BODY[@]}"})
  local -a QUEUE=() QDIR=()
  local CUR_DIR=$dir WHOLE=$text S_SUBSHELL=0 S_GITENV=0 paren=0 piped=0 k m cd_seen=0
  local -a S_W=() S_Q=() S_D=() S_HD=()
  local G_DIR="" G_RISKY=0
  local -a G_CTX=() P_ARGS=() P_DYN=()
  local ntok=${#tok[@]}
  for ((k = 0; k <= ntok; k++)); do
    if ((k == ntok)) || [[ "${kind[k]}" == o ]]; then
      if ((${#S_W[@]} > 0)); then
        S_SUBSHELL=$((paren > 0 || piped))
        [[ "${S_W[0]}" == cd || "${S_W[0]}" == pushd || "${S_W[0]}" == popd ]] && cd_seen=1
        check_simple
      fi
      S_W=() S_Q=() S_D=() S_HD=() piped=0
      ((k == ntok)) && break
      case "${tok[k]}" in
        '(') paren=$((paren + 1)) ;;
        ')') paren=$((paren - 1)) ;;
        '|') piped=1 ;;
      esac
      continue
    fi
    if [[ "${kind[k]}" == r ]]; then
      if [[ "${tok[k]}" == '<<' ]]; then
        for m in "${!hdop[@]}"; do
          ((hdop[m] == k)) && S_HD+=("${hdbody[m]}")
        done
      fi
      if ((k + 1 < ntok)) && [[ "${kind[k + 1]}" == w ]]; then k=$((k + 1)); fi
      continue
    fi
    S_W+=("${tok[k]}") S_Q+=("${tq[k]}") S_D+=("${td[k]}")
  done
  for ((k = 0; k < ${#subs[@]}; k++)); do
    if ((cd_seen)); then check_text "${subs[k]}" "" $((depth + 1)); else check_text "${subs[k]}" "$dir" $((depth + 1)); fi
  done
  for ((k = 0; k < ${#QUEUE[@]}; k++)); do
    check_text "${QUEUE[k]}" "${QDIR[k]}" $((depth + 1))
  done
  return 0
}

# ── Self-test ────────────────────────────────────────────────────────────────

# shellcheck disable=SC2016 # the cases are literal command lines
self_test() {
  local tmp fails=0 total=0
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064 # expand tmp now, while it is set
  trap "rm -r -- '$tmp'" EXIT
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  local g=(git -c user.name=selftest -c user.email=selftest@example.test -c init.defaultBranch=main)
  "${g[@]}" init -q "$tmp/on-main"
  "${g[@]}" -C "$tmp/on-main" commit -q --allow-empty -m init
  "${g[@]}" init -q "$tmp/on-feature"
  "${g[@]}" -C "$tmp/on-feature" commit -q --allow-empty -m init
  git -C "$tmp/on-feature" checkout -q -b chore/narrow-push-hook
  "${g[@]}" init -q "$tmp/on-other"
  "${g[@]}" -C "$tmp/on-other" commit -q --allow-empty -m init
  git -C "$tmp/on-other" checkout -q -b scratch
  "${g[@]}" init -q "$tmp/detached"
  "${g[@]}" -C "$tmp/detached" commit -q --allow-empty -m init
  git -C "$tmp/detached" checkout -q --detach
  "${g[@]}" init -q "$tmp/upstream-main"
  "${g[@]}" -C "$tmp/upstream-main" commit -q --allow-empty -m init
  git -C "$tmp/upstream-main" checkout -q -b feat/x
  git -C "$tmp/upstream-main" config push.default upstream
  git -C "$tmp/upstream-main" config remote.origin.url "$tmp/on-main"
  git -C "$tmp/upstream-main" config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
  git -C "$tmp/upstream-main" config branch.feat/x.remote origin
  git -C "$tmp/upstream-main" config branch.feat/x.merge refs/heads/main
  "${g[@]}" init -q "$tmp/matching"
  "${g[@]}" -C "$tmp/matching" commit -q --allow-empty -m init
  git -C "$tmp/matching" checkout -q -b feat/y
  git -C "$tmp/matching" config push.default matching

  # expect <exit code> <repo directory> <command>
  expect() {
    local want=$1 dir=$tmp/$2 cmd=$3 rc=0
    total=$((total + 1))
    jq -n --arg c "$cmd" --arg d "$dir" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' |
      bash "$0" >/dev/null 2>&1 || rc=$?
    if [[ "$rc" != "$want" ]]; then
      echo "block_dangerous: self-test failed: exit $rc, wanted $want (in $2): $cmd" >&2
      fails=$((fails + 1))
    fi
  }

  # Force pushes whose destination is main or master.
  expect 2 on-feature 'git push --force origin main'
  expect 2 on-feature 'git push -f origin main'
  expect 2 on-feature 'git push --force-with-lease origin main'
  expect 2 on-feature 'git push --force-with-lease=main:abc123 origin main'
  expect 2 on-feature 'git push --force-with-lease --force-if-includes origin master'
  expect 2 on-feature 'git push origin +main'
  expect 2 on-feature 'git push --force origin HEAD:main'
  expect 2 on-feature 'git push origin +HEAD:refs/heads/master'
  expect 2 on-feature 'git push origin :main'
  expect 2 on-feature 'git push origin --delete main'
  expect 2 on-feature 'git push -d origin master'
  expect 2 on-feature 'git push --mirror origin'
  expect 2 on-feature 'git push --force --all origin'
  expect 2 on-feature 'git push -fu origin main'
  expect 2 on-feature 'git push --forc origin main'
  expect 2 on-feature 'git push -f origin "refs/heads/*:refs/heads/*"'
  expect 2 on-main 'git push --force'
  expect 2 on-main 'git push --force-with-lease --force-if-includes'
  expect 2 on-main 'git push -f origin HEAD'
  expect 2 on-feature "git -C $tmp/on-main push -f"
  expect 2 on-feature "cd $tmp/on-main && git push --force-with-lease"
  expect 2 upstream-main 'git push --force-with-lease'
  expect 2 matching 'git push --force'
  expect 2 on-feature 'git fetch origin main && git push --force origin main'
  expect 2 on-feature 'gh pr list; git push -f origin main | cat'
  expect 2 on-feature "bash -c 'git push -f origin main'"
  expect 2 on-feature 'eval "git push -f origin main"'
  expect 2 on-feature 'echo "$(git push -f origin main)"'
  expect 2 on-feature 'echo `git push -f origin main`'
  expect 2 on-feature $'bash <<\'EOF\'\ngit push -f origin main\nEOF'
  expect 2 on-feature 'GIT_DIR=/elsewhere git push -f'
  # Unsure: refused, with the reason.
  expect 2 on-feature 'git push -f origin "$BRANCH"'
  expect 2 on-feature 'git push -f origin {feat/a,main}'
  expect 2 detached 'git push --force'
  expect 2 on-feature 'cd "$REPO" && git push --force'
  expect 2 on-feature 'xargs git push -f < refs.txt'
  expect 2 on-feature 'git push --frobnicate -f origin feat/x'
  expect 2 on-feature 'echo "git push -f origin main" | bash'
  expect 2 on-feature 'git push -f origin "feat/x'
  # A force push to a branch that is not conventional-type.
  expect 2 on-feature 'git push --force origin scratch'
  expect 2 on-other 'git push --force-with-lease'

  # Allowed.
  expect 0 on-feature 'git push -f origin HEAD'
  expect 0 on-feature 'git fetch origin main && git rebase origin/main && git push --force-with-lease'
  expect 0 on-feature 'git push --force-with-lease origin feat/my-branch'
  expect 0 on-feature 'git push --force-with-lease origin chore/narrow-push-hook'
  expect 0 on-feature 'git push -f origin feat/maintenance'
  expect 0 on-feature 'git push -f origin main:feat/from-main'
  expect 0 on-feature "cd $tmp/on-feature && git push --force-with-lease"
  expect 0 on-main 'git push origin main'
  expect 0 on-main 'git push'
  expect 0 on-feature 'git push -u origin chore/narrow-push-hook'
  expect 0 on-feature 'git push origin :feat/old'
  expect 0 on-feature 'gh issue create --title "Narrow the hook" --body "A git fetch origin main && git rebase origin/main && git push --force-with-lease line was refused; git push --force origin main must stay refused."'
  expect 0 on-feature "git commit -m 'git push --force origin main is refused'"
  expect 0 on-feature "echo 'git push -f origin main'"
  expect 0 on-feature $'cat <<\'EOF\' > notes.txt\ngit push -f origin main\nEOF'
  expect 0 on-feature 'git log --oneline origin/main..HEAD'
  # The other refusals, unchanged.
  expect 2 on-feature 'rm -rf build'
  expect 0 on-feature 'rm -rf /tmp/scratch'
  expect 2 on-feature 'git rm LICENSE'
  expect 0 on-feature 'rm notes.txt'

  if ((fails > 0)); then
    echo "block_dangerous: self-test failed: $fails of $total cases." >&2
    return 1
  fi
  echo "block_dangerous: self-test OK ($total cases)."
}

if [[ "${1:-}" == "--self-test" ]]; then
  command -v jq >/dev/null 2>&1 || { echo "block_dangerous: the self-test needs jq." >&2; exit 1; }
  self_test
  exit $?
fi

trap on_exit EXIT

payload="$(cat)"

cwd=""
if command -v jq >/dev/null 2>&1; then
  cmd="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null || true)"
  cwd="$(printf '%s' "$payload" | jq -r '.cwd // empty' 2>/dev/null || true)"
else
  cmd="$payload"
fi
[[ -n "${cmd:-}" ]] || exit 0
[[ -n "$cwd" ]] || cwd=$PWD

# A delete carrying both -r and -f (combined or separate flags), unless it is
# scoped under /tmp.
if printf '%s' "$cmd" | grep -qE '(^|[;&|[:space:]])rm[[:space:]]+-[a-zA-Z]*([rR][a-zA-Z]*f|f[a-zA-Z]*[rR])' ||
  printf '%s' "$cmd" | grep -qE '(^|[;&|[:space:]])rm[[:space:]]+(-[a-zA-Z]+[[:space:]]+)*-[a-zA-Z]*[rR][a-zA-Z]*([[:space:]]+-[a-zA-Z]+)*[[:space:]]+-[a-zA-Z]*f'; then
  if ! printf '%s' "$cmd" | grep -qE 'rm[[:space:]]+-[a-zA-Z]+[[:space:]]+"?(/private)?/tmp/'; then
    echo "BLOCKED: a recursive forced delete is not allowed (block_dangerous hook). Delete specific files with 'git rm' or a plain 'rm <file>', or operate under /tmp." >&2
    exit 2
  fi
fi

# Force pushes: never to main or master, and only to a conventional-type
# branch. Without jq the command is not readable, so a push fails closed.
if [[ "$cmd" == *git* ]]; then
  if ! command -v jq >/dev/null 2>&1; then
    [[ "$cmd" != *push* ]] || fail_closed "jq is not installed, so the hook cannot read the command"
  else
    check_text "$cmd" "$cwd" 0
  fi
fi

# Never delete the licence or the working discipline.
if printf '%s' "$cmd" | grep -qE '(^|[;&|[:space:]])(git[[:space:]]+rm|rm)[^;|&]*(LICENSE|CLAUDE\.md)([[:space:]]|$|["'"'"';&|])'; then
  echo "BLOCKED: LICENSE (the Business Source License 1.1, the project licence) and CLAUDE.md (the working discipline) must not be deleted." >&2
  exit 2
fi

exit 0
