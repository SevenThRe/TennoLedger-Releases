using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;
class UpdateHost {
 public class Entry { public string path; public string sha256; public string before; public long size; }
 public class Plan { public int parent; public string root; public string token; public string version; public bool portable; public Entry[] files; public Entry[] remove; }
 enum UpdatePhase { Init, Verified, Applying, Starting, ReadyConfirmed, Committed, RollingBack, RolledBack }
 static string Hash(string p) {using(var f=File.OpenRead(p))using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(f)).Replace("-","").ToLowerInvariant();}
 static void NoLinks(string p) {for(var d=new DirectoryInfo(p);d!=null;d=d.Parent)if(d.Exists&&(d.Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked update directory");}
 static string Target(string root,string rel) {
  if(String.IsNullOrEmpty(rel)||rel.Contains("\\")||rel.Contains(":"))throw new IOException("Invalid update path");
  if(rel!="myframe-desktop.exe"&&!rel.StartsWith("collector/")&&!rel.StartsWith("helper/"))throw new IOException("Unexpected update path");
  foreach(var part in rel.Split('/')) if(part==""||part=="."||part==".."||part.EndsWith(".")||part.EndsWith(" ")||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new IOException("Invalid path segment");
  var dest=Path.GetFullPath(Path.Combine(root,rel.Replace('/',Path.DirectorySeparatorChar)));
  if(!dest.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new IOException("Path escaped root");
  NoLinks(Path.GetDirectoryName(dest));
  if(File.Exists(dest)&&(File.GetAttributes(dest)&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked target file");
  return dest;
 }
 static void State(string stage,string value) {
  var dest=Path.Combine(stage,"state");
  var tmp=Path.Combine(stage,"state."+Process.GetCurrentProcess().Id+"."+Guid.NewGuid().ToString("N")+".tmp");
  try {
   using(var fs=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
   using(var sw=new StreamWriter(fs,new System.Text.UTF8Encoding(false))) {
    sw.Write(value);
    sw.Flush();
    fs.Flush(true);
   }
   for(int attempt=0;attempt<6;attempt++) {
    try {
     if(File.Exists(dest))File.Replace(tmp,dest,null);
     else File.Move(tmp,dest);
     return;
    } catch(IOException) {
     if(attempt==5)throw;
     Thread.Sleep(30);
    }
   }
  } finally {
   try{if(File.Exists(tmp))File.Delete(tmp);}catch{}
  }
 }
 static string ReadState(string stage) {
  var path=Path.Combine(stage,"state");
  if(!File.Exists(path))return "";
  return File.ReadAllText(path).Trim();
 }
 static FileStream AcquireAckLock(string stage) {
  var path=Path.Combine(stage,"ack.lock");
  var until=DateTime.UtcNow.AddSeconds(5);
  while(true) {
   try {return new FileStream(path,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);}
   catch(IOException) {if(DateTime.UtcNow>=until)throw;Thread.Sleep(50);}
  }
 }
 static void TryDeletePending(string root,string token) {
  try {
   var pending=Path.Combine(root,".tennoledger-update","pending");
   if(File.Exists(pending)&&File.ReadAllText(pending).Trim()==token)File.Delete(pending);
  }catch{}
 }
 static void TryWritePid(string stage,int pid) {
  try {File.WriteAllText(Path.Combine(stage,"launched.pid"),pid.ToString());}catch{}
 }
 static int ReadLaunchedPid(string stage) {
  try {
   var path=Path.Combine(stage,"launched.pid");
   int pid;
   if(File.Exists(path)&&Int32.TryParse(File.ReadAllText(path).Trim(),out pid)&&pid>0)return pid;
  }catch{}
  return 0;
 }
 static bool ProcessMatchesTarget(Process p,string targetExe,bool fallbackToProcessName) {
  try {
   if(p.HasExited)return false;
  } catch { return false; }
  try {
   var path=Path.GetFullPath(p.MainModule.FileName);
   return String.Equals(path,targetExe,StringComparison.OrdinalIgnoreCase);
  } catch(System.ComponentModel.Win32Exception) {
   if(!fallbackToProcessName)return false;
   try {
    return !p.HasExited&&String.Equals(p.ProcessName,"myframe-desktop",StringComparison.OrdinalIgnoreCase);
   } catch { return false; }
  } catch(InvalidOperationException) {
   return false;
  } catch {
   return false;
  }
 }
 static bool IsAppRunning(string root,string stage,int excludePid) {
  var targetExe=Path.GetFullPath(Path.Combine(root,"myframe-desktop.exe"));
  var launchedPid=ReadLaunchedPid(stage);
  if(launchedPid>0&&launchedPid!=excludePid) {
   try {
    using(var p=Process.GetProcessById(launchedPid)) {
     if(ProcessMatchesTarget(p,targetExe,true))return true;
    }
   }catch{}
  }
  foreach(var p in Process.GetProcessesByName("myframe-desktop")) {
   try {
    if(p.Id==excludePid)continue;
    if(ProcessMatchesTarget(p,targetExe,true))return true;
   }catch{}finally{p.Dispose();}
  }
  return false;
 }
 static Process Launch(string root,string token,bool portable) {
  var p=new ProcessStartInfo(Path.Combine(root,"myframe-desktop.exe"));p.WorkingDirectory=root;p.UseShellExecute=false;
  if(portable)p.Arguments="--portable";
  p.EnvironmentVariables.Remove("TENNOLEDGER_UPDATE_ACK");
  p.EnvironmentVariables.Remove("TENNOLEDGER_UPDATE_ROLLBACK");
  if(token!=null)p.EnvironmentVariables["TENNOLEDGER_UPDATE_ACK"]=token;
  else p.EnvironmentVariables["TENNOLEDGER_UPDATE_ROLLBACK"]="1";
  return Process.Start(p);
 }
 static Process LaunchNormal(string root,bool portable) {
  var p=new ProcessStartInfo(Path.Combine(root,"myframe-desktop.exe"));p.WorkingDirectory=root;p.UseShellExecute=false;
  if(portable)p.Arguments="--portable";
  p.EnvironmentVariables.Remove("TENNOLEDGER_UPDATE_ACK");
  p.EnvironmentVariables.Remove("TENNOLEDGER_UPDATE_ROLLBACK");
  return Process.Start(p);
 }
 static void CheckTree(string dir) {
  NoLinks(dir);foreach(var item in Directory.GetFileSystemEntries(dir)){
   if((File.GetAttributes(item)&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked update cache");
   if(Directory.Exists(item))CheckTree(item);
  }
 }
 static void CleanOldStages(string root,string current) {
  try {
   var cache=Path.Combine(root,".tennoledger-update");
   if(!Directory.Exists(cache))return;
   var pendingToken="";
   try {var pf=Path.Combine(cache,"pending");if(File.Exists(pf))pendingToken=File.ReadAllText(pf).Trim();}catch{}
   var normalizedCurrent=Path.GetFullPath(current).TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);
   foreach(var dir in Directory.GetDirectories(cache))try {
    var full=Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);
    var token=Path.GetFileName(full);
    if(String.Equals(full,normalizedCurrent,StringComparison.OrdinalIgnoreCase)||!full.StartsWith(cache+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)||token.Length<8||token.Any(c=>!Char.IsLetterOrDigit(c)&&c!='-'))continue;
    if(!String.IsNullOrEmpty(pendingToken)&&String.Equals(token,pendingToken,StringComparison.OrdinalIgnoreCase))continue;
    var state=ReadState(full);
    var staleAbandoned=String.IsNullOrEmpty(state)&&(DateTime.UtcNow-Directory.GetLastWriteTimeUtc(full))>TimeSpan.FromHours(24);
    if(state!="committed"&&state!="rolled-back"&&!staleAbandoned)continue;
    CheckTree(full);Directory.Delete(full,true);
   }catch{}
  }catch{}
 }
 static void TryWriteError(string stage,string message) {
  try {File.WriteAllText(Path.Combine(stage,"error.txt"),message);}catch{}
 }
 static void BestEffortFinishCommit(string root,string stage,Plan plan) {
  CleanOldStages(root,stage);
  TryDeletePending(root,plan.token);
  try {using(var key=Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\TennoLedger",true)){
   if(key!=null&&String.Equals(Convert.ToString(key.GetValue("InstallLocation")).TrimEnd('\\'),root,StringComparison.OrdinalIgnoreCase)&&!String.IsNullOrEmpty(plan.version))key.SetValue("DisplayVersion",plan.version);
  }}catch(Exception e){try{File.WriteAllText(Path.Combine(stage,"metadata-error.txt"),e.Message);}catch{}}
 }
 static void RestoreFile(string backup,string dest,string expectedBefore) {
  if(!File.Exists(backup)||Hash(backup)!=expectedBefore)throw new IOException("Backup hash mismatch");
  var dir=Path.GetDirectoryName(dest);
  Directory.CreateDirectory(dir);
  NoLinks(dir);
  var tmp=dest+".tennoledger-restore.tmp";
  if(File.Exists(tmp)&&(File.GetAttributes(tmp)&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked restore temp file");
  try {
   File.Copy(backup,tmp,true);
   if(Hash(tmp)!=expectedBefore)throw new IOException("Restored temp hash mismatch");
   if(File.Exists(dest))File.Replace(tmp,dest,null);
   else File.Move(tmp,dest);
  } catch {
   try{if(File.Exists(tmp))File.Delete(tmp);}catch{}
   throw;
  }
 }
 static bool Rollback(Plan plan,string root,string stage) {
  var failures=new List<string>();
  foreach(var e in (plan.remove??new Entry[0]).Reverse())try {
   var dest=Target(root,e.path);var backup=Target(Path.Combine(stage,"backup"),e.path);
   var current=File.Exists(dest)?Hash(dest):null;if(current==e.before)continue;
   RestoreFile(backup,dest,e.before);
  }catch(Exception ex){failures.Add(e.path+": "+ex.Message);}
  foreach(var e in plan.files.Reverse())try {
   var dest=Target(root,e.path);var backup=Target(Path.Combine(stage,"backup"),e.path);
   var current=File.Exists(dest)?Hash(dest):null;
   if(current==e.before)continue;
   if(e.before==null) {
    if(current!=e.sha256)throw new IOException("Installed file changed after update");
    File.Delete(dest);
   } else {
    RestoreFile(backup,dest,e.before);
   }
  }catch(Exception ex){failures.Add(e.path+": "+ex.Message);}
  State(stage,failures.Count==0?"rolled-back":"rollback-failed");
  if(failures.Count>0)File.AppendAllText(Path.Combine(stage,"error.txt"),"\n"+String.Join("\n",failures));
  return failures.Count==0;
 }
 static int RunRecovery(string stage,string root,Plan plan,string targetExe,int callerPid) {
  try {
   if(callerPid>0){
    try{
     using(var caller=Process.GetProcessById(callerPid)){
      if(ProcessMatchesTarget(caller,targetExe,true)){
       if(!caller.WaitForExit(15000))return 2;
      }
     }
    }catch(ArgumentException){}
   }
   var ready=Path.Combine(stage,"ready");
   bool commitNow=false;
   using(var ack=AcquireAckLock(stage)) {
    var state=ReadState(stage);
    if(state=="committed"||state=="rolled-back"){TryDeletePending(root,plan.token);return 0;}
    if(File.Exists(ready)&&state!="rolling-back"&&state!="rolled-back"){State(stage,"committed");commitNow=true;}
    else if(IsAppRunning(root,stage,0)){return 2;}
    else {State(stage,"rolling-back");}
   }
   if(commitNow) {
    BestEffortFinishCommit(root,stage,plan);
    try {if(!IsAppRunning(root,stage,0))LaunchNormal(root,plan.portable);}catch{}
    return 0;
   }
   if(!Rollback(plan,root,stage))return 1;
   TryDeletePending(root,plan.token);
   try {Launch(root,null,plan.portable);}catch{}
   return 0;
  } catch(Exception error) {
   TryWriteError(stage,error.Message);
   return 1;
  }
 }
 static int RunNormalUpdate(string stage,string root,Plan plan,string targetExe) {
  UpdatePhase phase=UpdatePhase.Verified;
  bool readyConfirmed=false;
  Process launched=null;
  var readyPath=Path.Combine(stage,"ready");
  try {
   if(ReadState(stage)!="prepared")return 0;
   foreach(var e in plan.files) {
    var dest=Target(root,e.path);var incoming=Target(Path.Combine(stage,"files"),e.path);
    if(!File.Exists(incoming)||new FileInfo(incoming).Length!=e.size||Hash(incoming)!=e.sha256)throw new IOException("Staged file verification failed");
    if((File.Exists(dest)?Hash(dest):null)!=e.before)throw new IOException("Installed files changed during download");
   }
   if(plan.parent>0){
    try {
     using(var parent=Process.GetProcessById(plan.parent)){
      if(ProcessMatchesTarget(parent,targetExe,true)){
       if(!parent.WaitForExit(60000))throw new IOException("Application did not exit");
      }
     }
    }catch(ArgumentException){}
   }
   foreach(var e in plan.remove??new Entry[0]){if(Hash(Target(root,e.path))!=e.before)throw new IOException("Removed file changed during download");}
   State(stage,"applying");phase=UpdatePhase.Applying;
   foreach(var e in plan.files) {
    var dest=Target(root,e.path);var incoming=Target(Path.Combine(stage,"files"),e.path);var backup=Target(Path.Combine(stage,"backup"),e.path);
    Directory.CreateDirectory(Path.GetDirectoryName(dest));Directory.CreateDirectory(Path.GetDirectoryName(backup));
    if(File.Exists(dest))File.Replace(incoming,dest,backup);else File.Move(incoming,dest);
   }
   foreach(var e in plan.remove??new Entry[0]){var dest=Target(root,e.path);var backup=Target(Path.Combine(stage,"backup"),e.path);Directory.CreateDirectory(Path.GetDirectoryName(backup));File.Move(dest,backup);}
   State(stage,"starting");phase=UpdatePhase.Starting;
   launched=Launch(root,plan.token,plan.portable);TryWritePid(stage,launched.Id);
   var until=DateTime.UtcNow.AddSeconds(60);
   while(DateTime.UtcNow<until&&!File.Exists(readyPath)&&!launched.HasExited)Thread.Sleep(200);
   if(File.Exists(readyPath)){readyConfirmed=true;phase=UpdatePhase.ReadyConfirmed;}
   bool confirmed=false;
   using(var ack=AcquireAckLock(stage)) {
    if(File.Exists(readyPath)){readyConfirmed=true;phase=UpdatePhase.ReadyConfirmed;State(stage,"committed");phase=UpdatePhase.Committed;confirmed=true;}
    else {State(stage,"rolling-back");phase=UpdatePhase.RollingBack;}
   }
   if(!confirmed)throw new IOException("Updated application did not confirm startup");
   BestEffortFinishCommit(root,stage,plan);
   return 0;
  } catch(Exception error) {
   try {
    bool postReady=readyConfirmed||phase==UpdatePhase.ReadyConfirmed||phase==UpdatePhase.Committed;
    if(!postReady&&phase==UpdatePhase.Starting&&File.Exists(readyPath)) {
     string curState;
     try {curState=ReadState(stage);}catch{curState="starting";}
     postReady=curState!="rolling-back"&&curState!="rolled-back";
    }
    if(postReady) {
     TryWriteError(stage,error.Message);
     return phase==UpdatePhase.Committed?0:1;
    }
    if(launched!=null&&!launched.HasExited){
     try{launched.Kill();}catch{}
     if(!launched.WaitForExit(10000)&&!launched.HasExited){
      TryWriteError(stage,error.Message+"\nLaunched application did not exit before rollback");
      return 1;
     }
    }
    if(phase==UpdatePhase.Starting&&File.Exists(readyPath)) {
     string curState;
     try {curState=ReadState(stage);}catch{curState="starting";}
     if(curState!="rolling-back"&&curState!="rolled-back") {
      TryWriteError(stage,error.Message);
      return 1;
     }
    }
    TryWriteError(stage,error.Message);
    bool mutating=phase==UpdatePhase.Applying||phase==UpdatePhase.Starting||phase==UpdatePhase.RollingBack;
    bool restored=!mutating||Rollback(plan,root,stage);
    if(!mutating){State(stage,"rolled-back");phase=UpdatePhase.RolledBack;}
    if(restored){
     TryDeletePending(root,plan.token);
     if(!IsAppRunning(root,stage,0))Launch(root,null,plan.portable);
    }
   }catch{}
   return 1;
  }
 }
 static int Main(string[] args) {
  FileStream guard=null;
  try {
   bool recover=(args.Length==2&&args[1]=="--recover")||(args.Length==4&&args[1]=="--recover"&&args[2]=="--caller");
   int callerPid=0;
   if(args.Length==4&&recover&&!Int32.TryParse(args[3],out callerPid))throw new IOException("Invalid caller pid");
   if(args.Length!=1&&!recover)throw new IOException("Expected update stage");
   var stage=Path.GetFullPath(args[0]).TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);NoLinks(stage);
   var plan=new JavaScriptSerializer().Deserialize<Plan>(File.ReadAllText(Path.Combine(stage,"plan.json")));
   var root=Path.GetFullPath(plan.root).TrimEnd(Path.DirectorySeparatorChar,Path.AltDirectorySeparatorChar);
   if(plan.token.Length<8||plan.token.Any(c=>!Char.IsLetterOrDigit(c)&&c!='-'))throw new IOException("Invalid stage token");
   if(!String.Equals(stage,Path.Combine(root,".tennoledger-update",plan.token),StringComparison.OrdinalIgnoreCase))throw new IOException("Stage escaped install directory");
   var targetExe=Path.GetFullPath(Path.Combine(root,"myframe-desktop.exe"));
   try {guard=new FileStream(Path.Combine(stage,"lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);}catch(IOException){return 2;}
   var unique=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   foreach(var e in plan.files) {if(!unique.Add(e.path))throw new IOException("Duplicate file");Target(root,e.path);}
   foreach(var e in plan.remove??new Entry[0]){if(!unique.Add(e.path))throw new IOException("Duplicate removed file");Target(root,e.path);}
   if(recover)return RunRecovery(stage,root,plan,targetExe,callerPid);
   return RunNormalUpdate(stage,root,plan,targetExe);
  } catch {
   return 1;
  } finally {if(guard!=null)guard.Dispose();}
 }
}
