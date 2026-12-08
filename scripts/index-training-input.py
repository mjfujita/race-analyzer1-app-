"""Export aggregate-training inputs from a read-only local JRDB database.
No price, popularity, result IDM, same-race result feature, or private app state.
"""
import json,sqlite3,sys
from collections import defaultdict,Counter
from contextlib import closing
from pathlib import Path

source=Path(sys.argv[1]).resolve(strict=True)
indices=['idm','jockey_idx','info_idx','total_idx','training_idx','stable_idx','gekisou_idx']
with closing(sqlite3.connect(source.as_uri()+'?mode=ro',uri=True)) as db:
    db.row_factory=sqlite3.Row;db.execute('PRAGMA query_only=ON')
    entries=defaultdict(list);results=defaultdict(list)
    for row in db.execute('SELECT race_key,horse_no,ketto_id,'+','.join(indices)+' FROM jrdb_entries'):
        entries[row['race_key']].append(dict(row))
    for row in db.execute('SELECT race_key,race_date,horse_no,ketto_id,rank,field_size FROM jrdb_results'):
        results[row['race_key'],row['race_date']].append(dict(row))
    races=[];excluded=Counter()
    for row in db.execute("SELECT race_key,race_date,field_size FROM jrdb_races WHERE race_date<'20261205' ORDER BY race_date,race_key"):
        key,date,n=row;es=sorted(entries[key],key=lambda e:e['horse_no']);rs=results[key,date]
        if not 3<=n<=18 or len(es)!=n or len(rs)!=n or len(set(e['horse_no'] for e in es))!=n or {e['horse_no'] for e in es}!={r['horse_no'] for r in rs}:
            excluded['incomplete-field']+=1;continue
        by_no={r['horse_no']:r for r in rs}
        if any(e['ketto_id']!=by_no[e['horse_no']]['ketto_id'] for e in es) or any(r['field_size']!=n for r in rs) or sorted(r['rank'] or 0 for r in rs)!=list(range(1,n+1)):
            excluded['identity-or-abnormal-result']+=1;continue
        if any(not isinstance(e[c],(float,int)) for e in es for c in indices):
            excluded['missing-indices']+=1;continue
        races.append({'date':date,'id':key,'values':[[e[c] for c in indices] for e in es],
                      'order':[next(i for i,e in enumerate(es) if by_no[e['horse_no']]['rank']==rank) for rank in [1,2,3]]})
print(json.dumps({'indices':indices,'races':races,'audit':{'excluded':dict(excluded),'timing':'historical-input-time-unverified','missing':'historical-parser-zero-default-unverified'}}))
