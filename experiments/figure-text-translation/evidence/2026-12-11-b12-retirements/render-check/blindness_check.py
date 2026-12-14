# Written and run on 2026-12-12, after the predictions (2026-12-11).
# Were the two prediction agents blind to the render? Reads their transcripts (off-repo, in Claude Code's session
# store) and counts, per agent: tool calls; calls naming the release worktree, which held the uncommitted render;
# Read, Grep and Glob calls on 05-publication; and Bash calls naming 05-publication with no git command in them.
# It prints counts only, never transcript text, and names each agent by its route label from the workflow's
# journal.jsonl (started rows carry the agent id and the label), never by its id.
# Usage: python3 -I blindness_check.py <workflow transcript dir> <release worktree path fragment>
import glob, json, os, re, sys
d, wt = sys.argv[1], sys.argv[2]
label = {}
for line in open(os.path.join(d, 'journal.jsonl'), encoding='utf-8'):
    r = json.loads(line)
    if r.get('type') == 'started' and r.get('agentId'): label[r['agentId']] = r.get('label')
for f in sorted(glob.glob(os.path.join(d, 'agent-*.jsonl'))):
    calls = wt_calls = file_tools = bash_nogit = 0
    for line in open(f, encoding='utf-8'):
        try: r = json.loads(line)
        except ValueError: continue
        content = (r.get('message') or {}).get('content')
        for c in content if isinstance(content, list) else []:
            if c.get('type') != 'tool_use': continue
            calls += 1
            s = json.dumps(c.get('input'), ensure_ascii=False)
            if wt in s: wt_calls += 1
            if c.get('name') in ('Read', 'Grep', 'Glob') and '05-publication' in s: file_tools += 1
            if c.get('name') == 'Bash' and '05-publication' in s and not re.search(r'\bgit\b', s): bash_nogit += 1
    aid = os.path.basename(f)[len('agent-'):-len('.jsonl')]
    print(json.dumps({'route': label.get(aid, 'UNLABELLED'), 'tool_calls': calls, 'naming_release_worktree': wt_calls,
                      'read_grep_glob_on_05_publication': file_tools, 'bash_on_05_publication_without_git': bash_nogit}))
