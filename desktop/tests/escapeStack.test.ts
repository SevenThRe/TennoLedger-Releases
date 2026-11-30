import test from 'node:test';
import assert from 'node:assert/strict';
import {createEscapeStack,hasEscapeHandlers,pushEscapeHandler,type EscapeKeyEvent} from '../src/escapeStack.ts';

function makeEvent(overrides:Partial<EscapeKeyEvent>={}):EscapeKeyEvent&{prevented:boolean;stopped:boolean}{
 const state={
  key:'Escape',
  defaultPrevented:false,
  isComposing:false,
  altKey:false,
  ctrlKey:false,
  metaKey:false,
  shiftKey:false,
  prevented:false,
  stopped:false,
  preventDefault(){
   state.prevented=true;
   state.defaultPrevented=true;
  },
  stopPropagation(){
   state.stopped=true;
  },
  ...overrides,
 };
 return state;
}

test('escape stack invokes only the top-most handler in LIFO order and blocks underlying modals',()=>{
 const stack=createEscapeStack();
 const closed:string[]=[];
 const removeItemDetails=stack.push(()=>{closed.push('itemDetails');removeItemDetails();});
 const removeGuide=stack.push(()=>{closed.push('localGuide');removeGuide();});
 const removeDropdown=stack.push(()=>{closed.push('dropdown');removeDropdown();});

 const first=makeEvent();
 assert.equal(stack.handleKeyDown(first),true);
 assert.deepEqual(closed,['dropdown']);
 assert.equal(first.prevented,true);
 assert.equal(first.stopped,true);

 const second=makeEvent();
 assert.equal(stack.handleKeyDown(second),true);
 assert.deepEqual(closed,['dropdown','localGuide']);

 const third=makeEvent();
 assert.equal(stack.handleKeyDown(third),true);
 assert.deepEqual(closed,['dropdown','localGuide','itemDetails']);
 assert.equal(stack.size(),0);

 const fourth=makeEvent();
 assert.equal(stack.handleKeyDown(fourth),false);
 assert.equal(fourth.prevented,false);
 assert.equal(fourth.stopped,false);
});

test('handler returning false skips to the next lower handler; all false leaves event untouched',()=>{
 const stack=createEscapeStack();
 const calls:string[]=[];
 stack.push(()=>{calls.push('base');});
 stack.push(()=>{calls.push('skipped');return false;});

 const ev=makeEvent();
 assert.equal(stack.handleKeyDown(ev),true);
 assert.deepEqual(calls,['skipped','base']);
 assert.equal(ev.prevented,true);
 assert.equal(ev.stopped,true);

 const declineOnly=createEscapeStack();
 declineOnly.push(()=>false);
 declineOnly.push(()=>false);
 const untouched=makeEvent();
 assert.equal(declineOnly.handleKeyDown(untouched),false);
 assert.equal(untouched.prevented,false);
 assert.equal(untouched.stopped,false);
});

test('disposal is idempotent, removes exact entry, and ignores duplicate function identity collisions',()=>{
 const stack=createEscapeStack();
 let count=0;
 const shared=()=>{count+=1;};
 const removeFirst=stack.push(shared);
 const removeSecond=stack.push(shared);
 assert.equal(stack.size(),2);

 removeFirst();
 removeFirst();
 assert.equal(stack.size(),1);

 assert.equal(stack.handleKeyDown(makeEvent()),true);
 assert.equal(count,1);

 removeSecond();
 assert.equal(stack.size(),0);
});

test('ignores non-Escape keys, prevented events, IME composition, and modifier combos',()=>{
 const stack=createEscapeStack();
 let called=0;
 stack.push(()=>{called+=1;});

 for(const event of [
  makeEvent({key:'Enter'}),
  makeEvent({key:'Tab'}),
  makeEvent({defaultPrevented:true}),
  makeEvent({isComposing:true}),
  makeEvent({ctrlKey:true}),
  makeEvent({altKey:true}),
  makeEvent({metaKey:true}),
  makeEvent({shiftKey:true}),
 ]){
  assert.equal(stack.handleKeyDown(event),false);
  assert.equal(event.stopped,false);
 }
 assert.equal(called,0);
});

test('global pushEscapeHandler tracks stack occupancy safely without a browser window',()=>{
 assert.equal(hasEscapeHandlers(),false);
 const remove=pushEscapeHandler(()=>{});
 assert.equal(hasEscapeHandlers(),true);
 remove();
 remove();
 assert.equal(hasEscapeHandlers(),false);
});
