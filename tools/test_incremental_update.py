"""Exercise the real Windows updater in isolated directories, with tiny compiled apps."""
import argparse,ctypes,hashlib,json,os,subprocess,tempfile,time
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent

def digest(path):
    with path.open('rb')as f:return hashlib.file_digest(f,'sha256').hexdigest()

def compile_cs(source,output):
    compiler=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([str(compiler),'/nologo','/nowarn:0649','/target:winexe','/reference:System.Web.Extensions.dll','/out:'+str(output),str(source)],check=True,capture_output=True)

def fixture(folder,kind):
    path=folder/(kind+'.exe');source=folder/(kind+'.cs')
    if kind=='live':
        code='''using System;using System.IO;using System.Threading;class App {static int Main(){var root=AppDomain.CurrentDomain.BaseDirectory;File.WriteAllText(Path.Combine(root,"running.marker"),"live");Thread.Sleep(30000);return 0;}}'''
    else:
        code='''using System;using System.IO;class App {static int Main(){var root=AppDomain.CurrentDomain.BaseDirectory;File.WriteAllText(Path.Combine(root,"running.marker"),"KIND");CRASH var token=Environment.GetEnvironmentVariable("TENNOLEDGER_UPDATE_ACK");if(!String.IsNullOrEmpty(token))File.WriteAllText(Path.Combine(root,".tennoledger-update",token,"ready"),"ready");return 0;}}'''.replace('KIND',kind).replace('CRASH','return 13;' if kind=='crash' else '')
    source.write_text(code,encoding='utf-8')
    compile_cs(source,path);return path

def case(base,name,old,new,runner,fail=None):
    root=base/name;root.mkdir();(root/'helper').mkdir();(root/'account.sqlite3').write_bytes(b'preserved account');dest=root/'myframe-desktop.exe';dest.write_bytes(old.read_bytes())
    portable_marker=root/'portable';portable_db=root/'data/myframe.sqlite3';portable_webview=root/'data/EBWebView/Local Storage/state.bin'
    portable_marker.write_text('portable\n',encoding='utf-8')
    portable_db.parent.mkdir(parents=True,exist_ok=True);portable_db.write_bytes(b'preserved portable db')
    portable_webview.parent.mkdir(parents=True,exist_ok=True);portable_webview.write_bytes(b'preserved webview storage')
    stable=root/'helper/stable.dll';stable.write_bytes(b'unchanged');stamp=stable.stat().st_mtime_ns
    locked=root/'helper/locked.dll';locked.write_bytes(b'old dependency')
    obsolete=root/'helper/obsolete.dll';obsolete.write_bytes(b'old removed file')
    token='testcase-12345678';stage=root/'.tennoledger-update'/token;stage.mkdir(parents=True)
    old_stage=None
    if fail=='case-insensitive-stage':
        old_stage=root/'.tennoledger-update'/'oldstage-87654321'
        old_stage.mkdir(parents=True)
        (old_stage/'state').write_text('committed',encoding='utf-8')
    entries=[]
    for rel,data in [('myframe-desktop.exe',new.read_bytes()),('helper/locked.dll',b'new dependency')]:
        incoming=stage/'files'/rel;incoming.parent.mkdir(parents=True,exist_ok=True);incoming.write_bytes(data)
        entries.append(dict(path=rel,sha256=digest(incoming),size=len(data),before=digest(root/rel)))
    plan=dict(parent=2147483000,root=str(root),token=token,version='0.1.6',files=entries,remove=[dict(path='helper/obsolete.dll',before=digest(obsolete))])
    (stage/'plan.json').write_text(json.dumps(plan),encoding='utf-8');(stage/'state').write_text('prepared')
    (root/'.tennoledger-update/pending').write_text(token,encoding='utf-8')
    handle=None;live_proc=None
    if fail=='tamper':(stage/'files/myframe-desktop.exe').write_bytes(b'tampered')
    if fail=='locked':
        kernel=ctypes.WinDLL('kernel32',use_last_error=True);kernel.CreateFileW.restype=ctypes.c_void_p
        handle=kernel.CreateFileW(str(locked),0x80000000,0,None,3,0,None)
        assert handle not in (None,ctypes.c_void_p(-1).value)
    if fail in ('interrupted','ready-recovery','truncated-ready-recovery','corrupt-recovery','live-recovery','live-caller-recovery'):
        backup=stage/'backup/myframe-desktop.exe';backup.parent.mkdir(parents=True);backup.write_bytes(dest.read_bytes());dest.write_bytes(new.read_bytes())
        (stage/'backup/helper').mkdir();(stage/'backup/helper/locked.dll').write_bytes(locked.read_bytes());locked.write_bytes(b'new dependency')
        obsolete.replace(stage/'backup/helper/obsolete.dll')
        if fail=='ready-recovery':
            (stage/'state').write_text('starting');(stage/'ready').write_text('ready')
        elif fail=='truncated-ready-recovery':
            (stage/'state').write_text('');(stage/'ready').write_text('ready')
        elif fail=='corrupt-recovery':
            (stage/'state').write_text('applying');obsolete.write_bytes(b'partial-corrupt-copy')
        elif fail=='live-recovery':
            (stage/'state').write_text('starting')
            live_proc=subprocess.Popen([str(dest)])
            time.sleep(0.4)
            assert live_proc.poll() is None
        elif fail=='live-caller-recovery':
            (stage/'state').write_text('applying')
            live_proc=subprocess.Popen([str(dest)])
            time.sleep(0.4)
            assert live_proc.poll() is None
        else:
            (stage/'state').write_text('applying')
    try:
        stage_arg=str(stage).lower()+os.sep if fail=='case-insensitive-stage' else str(stage)
        if fail in ('interrupted','ready-recovery','truncated-ready-recovery','corrupt-recovery','live-recovery'):
            recover_flag=['--recover']
        elif fail=='live-caller-recovery':
            recover_flag=['--recover','--caller',str(live_proc.pid)]
        else:
            recover_flag=[]
        result=subprocess.run([str(runner),stage_arg]+recover_flag,timeout=80)
    finally:
        if handle:
            kernel.CloseHandle.argtypes=[ctypes.c_void_p];kernel.CloseHandle(handle)
        if live_proc is not None:
            live_proc.terminate();live_proc.wait(timeout=10)
    if fail=='live-recovery':
        assert result.returncode==2,(name,result.returncode)
        assert (stage/'state').read_text()=='starting'
        assert digest(dest)==digest(new)
        assert locked.read_bytes()==b'new dependency'
        assert not obsolete.exists()
        assert (root/'.tennoledger-update/pending').exists()
        return dict(case=name,state='starting',deferredWhileLive=True)
    if fail=='live-caller-recovery':
        assert result.returncode==2,(name,result.returncode)
        assert (stage/'state').read_text()=='applying'
        assert digest(dest)==digest(new)
        assert locked.read_bytes()==b'new dependency'
        assert not obsolete.exists()
        assert (root/'.tennoledger-update/pending').exists()
        return dict(case=name,state='applying',deferredOnLiveCaller=True)
    expected='committed' if (fail in (None,'case-insensitive-stage') and new.stem!='crash') or fail in ('ready-recovery','truncated-ready-recovery') else 'rolled-back'
    state=(stage/'state').read_text();assert state==expected,(name,state,(stage/'error.txt').read_text()if(stage/'error.txt').exists()else '')
    assert not (root/'.tennoledger-update/pending').exists(),(name,'pending should be cleared')
    if fail=='case-insensitive-stage':
        assert stage.exists(),'active stage must not be deleted by CleanOldStages'
        assert not old_stage.exists(),'old completed stage should be cleaned'
    assert digest(dest)==digest(new if expected=='committed' else old),name
    assert (root/'account.sqlite3').read_bytes()==b'preserved account'
    assert portable_marker.read_text(encoding='utf-8')=='portable\n'
    assert portable_db.read_bytes()==b'preserved portable db'
    assert portable_webview.read_bytes()==b'preserved webview storage'
    assert stable.read_bytes()==b'unchanged' and stable.stat().st_mtime_ns==stamp
    assert locked.read_bytes()==(b'new dependency' if expected=='committed' else b'old dependency')
    assert (not obsolete.exists()) if expected=='committed' else obsolete.read_bytes()==b'old removed file'
    return dict(case=name,state=state,unchangedDependencyPreserved=True)

def main():
    p=argparse.ArgumentParser();p.add_argument('--output',type=Path,required=True);a=p.parse_args();a.output.mkdir(parents=True,exist_ok=True)
    base=Path(tempfile.mkdtemp(prefix='acceptance-',dir=a.output)).resolve()
    runner=base/'Update.exe';compile_cs(ROOT/'desktop/src-tauri/update-host/Program.cs',runner)
    old=fixture(base,'old');new=fixture(base,'new');crash=fixture(base,'crash');live=fixture(base,'live')
    rows=[
        case(base,'success',old,new,runner),
        case(base,'case-insensitive-stage-and-cleanup',old,new,runner,'case-insensitive-stage'),
        case(base,'tampered-download',old,new,runner,'tamper'),
        case(base,'locked-dependency',old,new,runner,'locked'),
        case(base,'startup-failed',old,crash,runner),
        case(base,'interrupted-recovery',old,new,runner,'interrupted'),
        case(base,'ready-recovery-commits',old,new,runner,'ready-recovery'),
        case(base,'truncated-state-ready-commits',old,new,runner,'truncated-ready-recovery'),
        case(base,'corrupt-recovery-heals',old,new,runner,'corrupt-recovery'),
        case(base,'live-app-recovery-defers',old,live,runner,'live-recovery'),
        case(base,'live-caller-recovery-defers',old,live,runner,'live-caller-recovery'),
    ]
    (a.output/'installer-acceptance.json').write_text(json.dumps(rows,indent=2),encoding='utf-8');print(json.dumps(rows))
if __name__=='__main__':main()
