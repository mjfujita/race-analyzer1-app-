import {useCallback,useEffect,useRef,useState} from 'react'
import {readJournal,writeJournal,journalDate,mergeJournal} from './predictionJournal.js'
import {fetchPredictionJournal,saveJournalRecord} from './cloudStore.js'
import {readGroupRegistrations,writeGroupRegistrations,mergeGroupRegistrations} from './groupRegistration.js'
import {saveGroupRegistration} from './cloudStore.js'
const empty={predictions:[],results:[]}
export function usePredictionJournal({userId,race,connected,revision,raceOnly=false}){
  const date=journalDate(race),raceId=raceOnly?String(race.id):null
  const [registrations,setRegistrations]=useState([]),[registrationReady,setRegistrationReady]=useState(false)
  const [data,setData]=useState(empty),[remote,setRemote]=useState({receipts:{},legacy:[],official:[]}),[error,setError]=useState(''),[message,setMessage]=useState(''),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[refreshing,setRefreshing]=useState(false),[detailsError,setDetailsError]=useState('')
  const scope=useRef(''),refreshId=useRef(0),active=`${userId}:${date}:${raceId??'all'}`,saving=useRef(false),pending=useRef(null)
  const refresh=useCallback(async()=>{
    const requestId=++refreshId.current
    pending.current?.abort()
    const controller=new AbortController();pending.current=controller
    const isCurrent=()=>scope.current===active&&refreshId.current===requestId
    const signal=()=>AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])
    setError('');setDetailsError('');setLoading(true);setRefreshing(false)
    try{
      const local=readJournal(localStorage,userId,date)
      const localGroups=readGroupRegistrations(localStorage,userId,date)
      if(scope.current===active){setData(local);setRegistrations(localGroups)}
      if(connected){
        // Publish saved records before reading the much larger JRDB day archives.
        // A failed background enrichment must never hide a successfully read prediction.
        const response=await fetchPredictionJournal(date,signal(),raceId,true)
        if(!isCurrent())return
        const merged=await writeJournal(localStorage,userId,date,response)
        const groups=await writeGroupRegistrations(localStorage,userId,date,response.registrations??[])
        if(!isCurrent())return
        setData(merged);setRegistrations(groups);setRemote(old=>({...old,...response,receipts:{...old.receipts,...response.receipts}}));setRegistrationReady(true);setLoading(false);setRefreshing(true)
        try{
          const details=await fetchPredictionJournal(date,signal(),raceId)
          if(!isCurrent())return
          const complete=await writeJournal(localStorage,userId,date,details)
          const registrations=await writeGroupRegistrations(localStorage,userId,date,details.registrations??[])
          if(isCurrent()){setData(complete);setRegistrations(registrations);setRemote(old=>({...details,receipts:{...old.receipts,...details.receipts}}))}
        }catch(problem){if(isCurrent())setDetailsError(['TimeoutError','AbortError'].includes(problem.name)?'JRDBのレース情報の更新に時間がかかっています。保存済みの予想・結果は表示しています。':`JRDBのレース情報を更新できませんでした。保存済みの予想・結果は表示しています。${problem.message}`)}
      }else if(scope.current===active&&refreshId.current===requestId)setRegistrationReady(true)
    }catch(problem){if(scope.current===active&&refreshId.current===requestId)setError(problem.message)}
    finally{if(isCurrent()){setLoading(false);setRefreshing(false);pending.current=null}}
  },[userId,date,connected,active,raceId])
  // A race-data revision is a background refresh, not a new journal scope.
  // Keep the last confirmed registration while editing; the server still checks
  // replacesId and rejects stale cross-device updates on every save.
  useEffect(()=>{scope.current=active;setRegistrationReady(false);setData(empty);setRegistrations([]);setRemote({receipts:{},legacy:[],official:[]});return()=>{scope.current='';pending.current?.abort()}},[active])
  useEffect(()=>{void refresh()},[refresh,revision])
  const save=async record=>{
    if(saving.current)throw new Error('保存処理中です。')
    saving.current=true;setBusy(true);setError('');setMessage('')
    let locallySaved=false
    try{
      // Serialize result corrections at the server before publishing a local result.
      // A stale second device can refresh and retry without poisoning its append-only cache.
      let receipt=null
      if(connected&&record.kind==='result'){
        mergeJournal(readJournal(localStorage,userId,date),{predictions:[],results:[record]})
        receipt=await saveJournalRecord(record)
      }
      const merged=await writeJournal(localStorage,userId,date,{predictions:record.kind==='selection'?[record]:[],results:record.kind==='result'?[record]:[]})
      locallySaved=true;setData(merged);setMessage('このブラウザに保存しました。')
      if(connected){
        receipt??=await saveJournalRecord(record)
        setRemote(old=>({...old,receipts:{...old.receipts,[record.id]:receipt.receivedAt}}));setMessage('クラウドにも保存しました。')
      }
    }catch(problem){
      setError(`${problem.message} ${locallySaved?'ブラウザの記録は保存済みです。「未同期の記録を再送」で同期できます。':'今回の登録は未完了です。入力内容を保持しています。再読込してから再送してください。'}`)
      if(!locallySaved)throw problem
    }
    finally{saving.current=false;setBusy(false)}
  }
  const registerGroups=async record=>{
    if(saving.current)throw new Error('保存処理中です。')
    saving.current=true;setBusy(true);setError('');setMessage('')
    try{
      mergeGroupRegistrations(readGroupRegistrations(localStorage,userId,date),[record])
      const receipt=connected?await saveGroupRegistration(record):null
      const groups=await writeGroupRegistrations(localStorage,userId,date,[record])
      setRegistrations(groups)
      if(receipt)setRemote(old=>({...old,receipts:{...old.receipts,[record.id]:receipt.receivedAt}}))
      setMessage(connected?'グループをクラウドに登録し、結果・集計に反映しました。':'グループをこのブラウザに登録し、結果・集計に反映しました。')
    }catch(problem){setError(`${problem.message} グループの登録は未完了です。設定は保持しています。`);throw problem}
    finally{saving.current=false;setBusy(false)}
  }
  const resend=async()=>{
    if(saving.current||!connected)return
    saving.current=true;setBusy(true);setError('')
    try{for(const record of registrations)await saveGroupRegistration(record);for(const record of [...data.predictions,...data.results])await saveJournalRecord(record);await refresh();setMessage('保存済み記録をクラウドへ同期しました。')}
    catch(problem){setError(problem.message)}finally{saving.current=false;setBusy(false)}
  }
  return {data,registrations,registrationReady,registerGroups,remote,error,detailsError,message,loading,refreshing,busy,save,refresh,resend,connected}
}
