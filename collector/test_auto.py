import io
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from auto import (
    Aliases,
    CaptureRecord,
    Confirmation,
    ControlInbox,
    OcrScheduler,
    RIVEN_REROLL_MARKERS,
    RelicSelectionSession,
    Signals,
    Tail,
    alternate_reward_scale,
    crop_riven_region,
    hud_viewport,
    inventory_observations,
    is_dark_frame,
    recognize_reward_frame,
    relic_selection_era,
    reward_cards,
    reward_screen_closed,
    reward_screen_visible,
    riven_ocr,
    riven_screen_closed,
    selection_title_ocr,
)


def line(text,x=100,y=300,w=100,h=20):
    return dict(text=text,x=x,y=y,w=w,h=h,confidence=.99)

class AutoTests(unittest.TestCase):
    def test_reward_title_recovers_missed_log_without_matching_inventory(self):
        for text in ['虚空裂缝 / 报酬', '虛空裂縫 / 報酬', 'VOID FISSURE / REWARDS']:
            self.assertTrue(reward_screen_visible([line(text,y=70)],1080))
        self.assertFalse(reward_screen_visible([line('Prime 蓝图',y=450)],1080))
        self.assertFalse(reward_screen_visible([line('虚空裂缝 / 报酬',y=800)],1080))

    def test_reward_quantity_prefix_preserves_forma_identity(self):
        aliases=Aliases([dict(id='forma',name='Forma Blueprint',zh='Forma 蓝图')])
        for text in ['2 X Forma 蓝图','2XForma蓝图','2 × Forma Blueprint']:
            self.assertEqual(aliases.exact(text),'forma')

    def test_game_chinese_century_labels_and_reentry_heartbeat(self):
        for text,era in [('古世纪','Lith'),('前世纪','Meso'),('中世纪','Neo'),('后世纪','Axi')]:
            self.assertEqual(relic_selection_era([line(text,x=25,y=70,w=120)],1000,1000),era)
        session=RelicSelectionSession()
        first=session.observe('Meso',0)
        self.assertEqual(first[0],'relic-selection')
        self.assertIsNone(session.observe('Meso',3))
        heartbeat=session.observe('Meso',12)
        self.assertEqual(heartbeat[1]['selectionSession'],first[1]['selectionSession'])
        self.assertEqual(session.observe('Axi',13)[1]['era'],'Axi')
        self.assertIsNone(session.observe(None,16))
        self.assertEqual(session.observe(None,19)[0],'relic-selection-ended')
        second=session.observe('Meso',22)
        self.assertNotEqual(second[1]['selectionSession'],first[1]['selectionSession'])

    def test_selection_tier_requires_one_confident_title_not_reward_grid(self):
        self.assertEqual(relic_selection_era([line('古纪 遗物',x=25,y=70,w=120)],1000,1000),'Lith')
        self.assertEqual(relic_selection_era([line('AXI RELICS',x=25,y=70,w=120)],1000,1000),'Axi')
        self.assertIsNone(relic_selection_era([line('Lith L1',x=300,y=400)],1000,1000))
        self.assertIsNone(relic_selection_era([line('Lith',x=20,y=30,w=50),line('Axi',x=20,y=70,w=50)],1000,1000))
        low=line('Lith',x=20,y=30,w=50);low['confidence']=.6
        self.assertIsNone(relic_selection_era([low],1000,1000))

    def test_capture_protocol_binds_results_and_always_closes_after_failure(self):
        events=[]
        with patch('auto.emit',side_effect=lambda kind,**fields:events.append((kind,fields))):
            with CaptureRecord() as capture:
                capture.emit('trade-candidate',capturedAt='later',candidate={})
                capture.emit('relic',capturedAt='later',cards=[])
            with self.assertRaises(RuntimeError):
                with CaptureRecord():
                    raise RuntimeError('synthetic')
        self.assertEqual([kind for kind,_ in events],['capture-start','trade-candidate','relic','capture-end','capture-start','capture-end'])
        first=events[0][1]['captureId']
        self.assertTrue(events[0][1]['startedAt'])
        self.assertTrue(all(fields['captureId']==first for _,fields in events[:4]))
        self.assertNotEqual(first,events[4][1]['captureId'])
        self.assertEqual(events[4][1]['captureId'],events[5][1]['captureId'])

    def test_tail_skips_history_chunked_and_rotation(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)/'EE.log'
            path.write_bytes(b'old\n')
            tail = Tail(path)
            self.assertEqual(tail.poll(), [])
            with path.open('ab') as out: out.write(b'new')
            self.assertEqual(tail.poll(), [])
            with path.open('ab') as out: out.write(b' record\n')
            self.assertEqual(tail.poll(), ['new record'])
            path.write_bytes(b'fresh\n')
            self.assertEqual(tail.poll(), ['fresh'])
            path.rename(Path(root)/'old.log')
            path.write_bytes(b'replaced\n')
            self.assertEqual(tail.poll(), ['replaced'])

    def test_tail_bounded(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'EE.log';path.write_bytes(b'')
            tail=Tail(path);tail.poll()
            path.write_bytes(b'a'*70000)
            self.assertEqual(tail.poll(), [])
            with path.open('ab') as out: out.write(b'end\nvalid\n')
            self.assertEqual(tail.poll(), ['valid'])

    def test_tail_preserves_complete_line_before_oversized_pending(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'EE.log'
            path.write_bytes(b'')
            tail = Tail(path)
            self.assertEqual(tail.poll(), [])
            with path.open('ab') as out:
                out.write(b'Got rewards\n' + b'A' * 70000)
            self.assertEqual(tail.poll(), ['Got rewards'])
            with path.open('ab') as out:
                out.write(b'TAIL\nnext\n')
            self.assertEqual(tail.poll(), ['next'])

    def test_tail_resets_discard_on_rotation_and_truncation(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'EE.log'
            path.write_bytes(b'')
            tail = Tail(path)
            self.assertEqual(tail.poll(), [])
            with path.open('ab') as out:
                out.write(b'A' * 70000)
            self.assertEqual(tail.poll(), [])
            # Truncate in place: first line of the new log must not be dropped.
            path.write_bytes(b'fresh-after-truncate\n')
            self.assertEqual(tail.poll(), ['fresh-after-truncate'])
            # Trigger discard again, then rotate via rename + recreate.
            with path.open('ab') as out:
                out.write(b'B' * 70000)
            self.assertEqual(tail.poll(), [])
            path.rename(Path(root) / 'EE.old.log')
            path.write_bytes(b'fresh-after-rotate\n')
            self.assertEqual(tail.poll(), ['fresh-after-rotate'])

    def test_tail_handles_permission_error_without_crashing(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'EE.log'
            path.write_bytes(b'initial\n')
            tail = Tail(path)
            self.assertEqual(tail.poll(), [])
            with path.open('ab') as out:
                out.write(b'Got rewards\n')
            with patch.object(Path, 'open', side_effect=PermissionError('sharing violation')):
                self.assertEqual(tail.poll(), [])
            self.assertEqual(tail.poll(), ['Got rewards'])

    def test_replay_and_signals(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'EE.log';path.write_bytes(b'Got rewards\n')
            self.assertEqual(Tail(path,True).poll(), ['Got rewards'])
        signals=Signals()
        self.assertTrue(signals.accept('Script [Info]: Got rewards'))
        signals.accept('activeMissionTag=VoidT5')
        self.assertFalse(signals.accept('Got rewards'))
        signals.accept('"activeMissionTag" : "VoidT4"')
        self.assertTrue(signals.accept('Got rewards'))

    def test_wrapped_rewards_and_ambiguous_aliases(self):
        aliases=Aliases([dict(id='a',name='Gunsen Prime Handle'),dict(id='b',name='Forma Blueprint')])
        cards=reward_cards([line('Gunsen Prime'),line('Handle',y=325),line('Forma Blueprint',x=600)],aliases,1000,1000)
        self.assertEqual([c['itemId'] for c in cards],['a','b'])
        aliases=Aliases([dict(id='a',name='Same'),dict(id='b',name='Same')])
        self.assertEqual(reward_cards([line('Same')],aliases,1000,1000),[])

    def test_reward_screen_close_uses_actual_log_markers(self):
        self.assertTrue(reward_screen_closed('8608.474 Script [Info]: ProjectionRewardChoice.lua: Relic reward screen shut down'))
        self.assertTrue(reward_screen_closed('ProjectionRewardChoice.lua: Reward choice force closed'))
        self.assertFalse(reward_screen_closed('ProjectionsCountdown.lua: Relic timer closed'))
        self.assertFalse(reward_screen_closed('ProjectionRewardChoice.lua: Relic rewards initialized'))

    def test_reward_columns_preserve_unknown_and_wrapped_prime_blueprints(self):
        aliases=Aliases([dict(id='frame',name='Test Prime',zh='Test Prime',recipe={'parts':[{'itemId':'bp'}]}),dict(id='bp',name='Blueprint'),dict(id='neuro',name='Test Prime Neuroptics Blueprint',zh='Test Prime 头部神经光元 蓝图'),dict(id='pet',name='铁甲狐帕菲拉')])
        rows=[line('Test Prime 蓝图',x=50,y=430),line('Test Prime 头部神经',x=500,y=416,w=200,h=31),line('光元蓝图',x=545,y=445,w=110,h=34),line('Unknown Prime 蓝图',x=800,y=430),line('铁甲狐帕菲拉',x=50,y=300)]
        cards=reward_cards(rows,aliases,1000,1000,menu_scale={'mode':'full','percent':100})
        self.assertEqual([c['itemId'] for c in cards],['bp','neuro',None])
        self.assertEqual(reward_cards([line('铁甲狐帕菲拉')],aliases,1000,1000),[])

    def test_inventory_requires_heading_exact_name_and_explicit_count(self):
        aliases=Aliases([dict(id='a',name='Forma')])
        values=[line('INVENTORY',y=50),line('Forma'),line('x12',y=270)]
        self.assertEqual(inventory_observations(values,aliases,1000,1000),[dict(itemId='a',quantity=12)])
        self.assertEqual(inventory_observations(values[1:],aliases,1000,1000),[])
        self.assertEqual(inventory_observations(values[:2],aliases,1000,1000),[])
        self.assertEqual(inventory_observations([values[0],line('F0rma'),values[2]],aliases,1000,1000),[])

    def test_inventory_rejects_crosscard_quantity(self):
        aliases=Aliases([dict(id='a',name='Forma'),dict(id='b',name='Ferrite')])
        values=[line('INVENTORY',y=50),line('Forma'),line('Ferrite',y=330),line('x12',y=290)]
        self.assertEqual(inventory_observations(values,aliases,1000,1000),[])

    def test_full_parent_alias_and_created_fallback(self):
        aliases=Aliases([dict(id='a',name='Gunsen Prime',recipe={'parts':[{'itemId':'b'}]}),dict(id='b',name='Handle')])
        self.assertEqual(aliases.exact('Gunsen Prime Handle'),'b')
        signals=Signals()
        self.assertTrue(signals.accept('1167.854 Sys [Info]: Created /Lotus/Interface/ProjectionRewardChoice.swf'))
        signals.accept('activeMissionTag=VoidT5')
        self.assertFalse(signals.accept('Created /Lotus/Interface/ProjectionRewardChoice.swf'))

    def test_confirmation_requires_two_frames_and_deduplicates(self):
        confirm=Confirmation();obs=[dict(itemId='a',quantity=2)]
        self.assertFalse(confirm.accept(obs));self.assertTrue(confirm.accept(obs))
        self.assertFalse(confirm.accept(obs));self.assertFalse(confirm.accept([]))
        self.assertFalse(confirm.accept(obs));self.assertFalse(confirm.accept(obs))
        changed=[dict(itemId='a',quantity=3)]
        self.assertFalse(confirm.accept(changed));self.assertTrue(confirm.accept(changed))

    def test_reward_cards_fuzzy_matches_single_char_typos_without_false_positives(self):
        aliases = Aliases([
            dict(id='fang_weapon', name='Fang Prime', zh='狼牙 Prime', recipe={'parts': [{'itemId': 'fang_bp'}, {'itemId': 'fang_handle'}, {'itemId': 'fang_blade'}]}),
            dict(id='fang_bp', name='Blueprint', zh=''),
            dict(id='fang_handle', name='Handle', zh='握柄'),
            dict(id='fang_blade', name='Blade', zh='刀刃'),
            dict(id='pet', name='铁甲狐帕菲拉'),
        ])
        rows = [
            line('Fanq Prime Handle', x=50, y=420),
            line('Fang Prime', x=350, y=405, w=120, h=20),
            line('Blueprlnt', x=360, y=430, w=100, h=20),
            line('狼牙 Prlme 刀刃', x=650, y=420),
            line('铁甲狐帕菲拉', x=850, y=420),
        ]
        cards = reward_cards(rows, aliases, 1000, 1000, menu_scale={'mode': 'full', 'percent': 100})
        self.assertEqual([c['itemId'] for c in cards], ['fang_handle', 'fang_bp', 'fang_blade'])
        self.assertEqual([c['quantity'] for c in cards], [1, 1, 1])

        ambiguous = Aliases([
            dict(id='a', name='Alpha Prime Blade'),
            dict(id='b', name='Alpha Prime Blade'),
        ])
        cards = reward_cards([line('Alpha Prime Blad3', x=100, y=420)], ambiguous, 1000, 1000)
        self.assertEqual([(c['itemId'], c['matchStatus']) for c in cards], [(None, 'unresolved')])

    def test_reward_cards_preserves_double_forma_quantity_and_partial_blueprint_drops(self):
        aliases = Aliases([
            dict(id='forma_built', name='Forma', zh='Forma'),
            dict(id='forma_bp', name='Forma Blueprint', zh='Forma 蓝图'),
        ])
        rows = [
            line('2x Forma Blueprint', x=50, y=420),
            line('2 x Forma 蓝图', x=300, y=420),
            line('Forma Bluepr', x=550, y=420),
            line('2x Forma 蓝', x=800, y=420),
        ]
        cards = reward_cards(rows, aliases, 1000, 1000)
        self.assertEqual([(c['itemId'], c['quantity']) for c in cards], [
            ('forma_bp', 2), ('forma_bp', 2), ('forma_bp', 1), ('forma_bp', 2),
        ])
        bare = reward_cards([line('2x Forma', x=100, y=420)], aliases, 1000, 1000)
        self.assertEqual([(c['itemId'], c['quantity']) for c in bare], [('forma_bp', 2)])

    def test_reward_cards_keeps_unresolved_garbled_prime_and_non_ascii_rewards(self):
        aliases = Aliases([
            dict(id='bp', name='Test Prime Blueprint', zh='Test Prime 蓝图'),
            dict(id='pet', name='铁甲狐帕菲拉'),
        ])
        rows = [
            line('未知战甲 Prlme 蓝图', x=50, y=420),
            line('未知战甲 头部神经光元 蓝图', x=400, y=420),
            line('铁甲狐帕菲拉', x=750, y=420),
        ]
        cards = reward_cards(rows, aliases, 1000, 1000)
        self.assertEqual([(c['itemId'], c['matchStatus']) for c in cards], [
            (None, 'unresolved'), (None, 'unresolved'),
        ])

    def test_dark_frame_guard_does_not_burn_reward_misses(self):
        class FakeImage:
            def __init__(self, luma):
                self._luma = luma
            def convert(self, _mode):
                return self
            def resize(self, _size):
                return self
            def getdata(self):
                return [self._luma] * (64 * 36)

        self.assertTrue(is_dark_frame(FakeImage(0)))
        self.assertTrue(is_dark_frame(FakeImage(12)))
        self.assertFalse(is_dark_frame(FakeImage(64)))

        sched = OcrScheduler(now=0.0)
        sched.open_reward(10.0)
        self.assertFalse(sched.record_reward_result(True, 11.0, dark=False))
        self.assertTrue(sched.reward_seen)
        for t in (11.5, 12.0, 12.5, 13.0):
            self.assertFalse(sched.record_reward_result(False, t, dark=True))
        self.assertEqual(sched.reward_misses, 0)
        self.assertFalse(sched.record_reward_result(False, 13.5, dark=False))
        self.assertFalse(sched.record_reward_result(False, 14.0, dark=False))
        self.assertTrue(sched.record_reward_result(False, 14.5, dark=False))
        self.assertIsNone(sched.reward_session)

    def test_ocr_scheduler_event_driven_and_idle_heartbeat_only(self):
        signals = Signals()
        sched = OcrScheduler(now=0.0)
        # Idle combat/orbiter: nothing fires at 1s/2s/3s; only lightweight selection heartbeat at 4s.
        self.assertIsNone(sched.next_action(1.0))
        self.assertIsNone(sched.next_action(3.9))
        self.assertEqual(sched.next_action(4.0), 'selection')
        sched.mark_ran('selection', 4.0, selection_active=False)
        self.assertIsNone(sched.next_action(5.0))
        self.assertEqual(sched.next_action(8.0), 'selection')

        # Active relic selection polls every 1s.
        sched.mark_ran('selection', 8.0, selection_active=True)
        self.assertIsNone(sched.next_action(8.5, selection_active=True))
        self.assertEqual(sched.next_action(9.0, selection_active=True), 'selection')

        # Selection open EE.log trigger (debounced against UIConsoleTrigger::Open).
        sched.on_log_line('UIConsoleTrigger::Open()', 10.0, signals)
        sched.on_log_line('ThemedProjectionManager.lua: LoadingCompleteEnd', 10.5, signals)
        self.assertIsNone(sched.selection_due)
        sched.on_log_line('ThemedProjectionManager.lua: LoadingCompleteEnd', 12.0, signals)
        self.assertAlmostEqual(sched.selection_due, 12.75)
        self.assertEqual(sched.next_action(12.75), 'selection')
        sched.mark_ran('selection', 12.75, selection_active=False)

        # Riven triggers: chat link, reroll diorama, and Cycle Riven dialog.
        sched.on_log_line('ThemedDetailedPurchaseDialog.lua: PopulateInfo->/Lotus/StoreItems/Upgrades/Mods/Randomized/Foo', 20.0, signals)
        self.assertIsNone(sched.next_action(20.1))
        self.assertEqual(sched.next_action(20.45), 'riven')
        self.assertEqual(sched.riven_mode, 'chat')
        sched.mark_ran('riven', 20.45)
        sched.record_riven_result(True, 20.45)
        for t in (21.2, 22.0, 22.8):
            sched.record_riven_result(False, t)
        self.assertEqual(sched.riven_until, 0.0)

        sched.on_log_line('OmegaRerollSelection.lua: Diorama setup', 30.0, signals)
        self.assertEqual(sched.next_action(30.6), 'riven')
        self.assertEqual(sched.riven_mode, 'reroll')
        sched.clear_riven()

        sched.on_log_line('Dialog::CreateOkCancel(description=Cycle Riven', 40.0, signals)
        self.assertEqual(sched.next_action(40.6), 'riven')
        self.assertEqual(sched.riven_mode, 'reroll')
        sched.clear_riven()

        # Reward trigger + close marker.
        sched.on_log_line('Script [Info]: Got rewards', 50.0, signals)
        self.assertIsNone(sched.next_action(50.2))
        self.assertEqual(sched.next_action(50.65), 'reward')
        self.assertEqual(
            sched.on_log_line('ProjectionRewardChoice.lua: Relic reward screen shut down', 51.0, signals),
            'relic-rewards-ended',
        )
        self.assertNotEqual(sched.next_action(51.5), 'reward')

        # Opt-in inventory OCR remains schedulable when requested.
        sched_inv = OcrScheduler(now=0.0)
        self.assertEqual(sched_inv.next_action(0.5, inventory_ocr=True), 'inventory')

    def test_selection_title_ocr_crops_only_top_left_roi(self):
        cropped = []

        class FakeArray:
            def __getitem__(self, _key):
                return self
            def copy(self):
                return self

        class FakeImage:
            width = 1920
            height = 1080
            def crop(self, box):
                cropped.append(box)
                return self
            def convert(self, _mode):
                return self

        fake_np = SimpleNamespace(asarray=lambda _img: FakeArray())
        seen_inputs = []

        def fake_engine(arr):
            seen_inputs.append(arr)
            return [([[20, 40], [160, 40], [160, 80], [20, 80]], 'AXI RELICS', 0.98)], None

        with patch.dict(sys.modules, {'numpy': fake_np}):
            lines = selection_title_ocr(fake_engine, FakeImage())

        self.assertEqual(cropped, [(0, 0, 480, 237)])
        self.assertEqual(len(seen_inputs), 1)
        self.assertEqual(relic_selection_era(lines, 1920, 1080), 'Axi')

    def test_control_inbox_reads_jsonl_ignores_malformed_and_handles_eof(self):
        oversized = '{"type":"reward-open","pad":"' + ('x' * 70000) + '"}\n'
        payload = (
            '\n'
            '{"type":"mission-era","era":"Axi","requiem":false}\n'
            'not-json\n'
            '[1, 2, 3]\n'
            + oversized
            + '{"type":"reward-open","era":"Axi"}\n'
            '{"type":"riven-close"}\n'
        )
        inbox = ControlInbox(stream=io.StringIO(payload), start=True)
        inbox._thread.join(timeout=2.0)
        self.assertTrue(inbox.closed)
        self.assertEqual(inbox.poll(), [
            {'type': 'mission-era', 'era': 'Axi', 'requiem': False},
            {'type': 'reward-open', 'era': 'Axi'},
            {'type': 'riven-close'},
        ])
        self.assertEqual(inbox.poll(), [])
        empty_inbox = ControlInbox(stream=None, start=True)
        self.assertEqual(empty_inbox.poll(), [])

    def test_ocr_scheduler_on_control_handles_all_rust_messages(self):
        signals = Signals()
        sched = OcrScheduler(now=0.0)
        session = RelicSelectionSession()

        # Mission era + requiem guard.
        sched.on_control({'type': 'mission-era', 'era': 'Requiem', 'requiem': True}, 1.0, signals)
        self.assertTrue(signals.requiem)
        self.assertIsNone(sched.last_era)
        sched.on_control({'type': 'reward-open', 'era': None}, 2.0, signals)
        self.assertIsNone(sched.reward_due)

        sched.on_control({'type': 'mission-era', 'era': 'Axi', 'requiem': False}, 3.0, signals)
        self.assertFalse(signals.requiem)
        self.assertEqual(sched.last_era, 'Axi')

        # reward-open respects 2.0s dedup window and records era.
        sched.on_control({'type': 'reward-open', 'era': 'Meso'}, 10.0, signals)
        self.assertEqual(sched.last_era, 'Meso')
        first_session = sched.reward_session
        self.assertAlmostEqual(sched.reward_due, 10.65)
        sched.on_control({'type': 'reward-open', 'era': 'Meso'}, 11.0, signals)
        self.assertEqual(sched.reward_session, first_session)

        # reward-close clears reward and returns relic-rewards-ended.
        self.assertEqual(sched.on_control({'type': 'reward-close'}, 12.0, signals), 'relic-rewards-ended')
        self.assertIsNone(sched.reward_session)
        self.assertEqual(sched.reward_until, 0.0)

        # selection-open respects console debounce, records era, and falls back afterReward when OCR misses.
        sched.last_console = 19.5
        sched.on_control({'type': 'selection-open', 'era': 'Neo', 'afterReward': True}, 20.0, signals)
        self.assertIsNone(sched.selection_due)
        self.assertEqual(sched.last_era, 'Neo')
        sched.on_control({'type': 'selection-open', 'era': None, 'afterReward': True}, 22.0, signals)
        self.assertAlmostEqual(sched.selection_due, 22.75)
        self.assertEqual(sched.pending_selection_era, 'Neo')
        effective = sched.resolve_selection_era(None)
        self.assertEqual(effective, 'Neo')
        # One-shot fallback is consumed so subsequent misses still let RelicSelectionSession close cleanly.
        self.assertIsNone(sched.resolve_selection_era(None))
        started = session.observe(effective, 22.75)
        self.assertEqual(started[0], 'relic-selection')
        self.assertEqual(started[1]['era'], 'Neo')

        # selection-close clears pending selection and closes active RelicSelectionSession.
        sched.selection_due = 25.0
        self.assertEqual(sched.on_control({'type': 'selection-close'}, 23.0, signals), 'relic-selection-ended')
        self.assertIsNone(sched.selection_due)
        ended = session.close()
        self.assertEqual(ended[0], 'relic-selection-ended')
        self.assertIsNone(session.close())

        # riven-open (chat & reroll) and riven-close.
        sched.on_control({'type': 'riven-open', 'mode': 'chat'}, 30.0, signals)
        self.assertEqual(sched.riven_mode, 'chat')
        self.assertAlmostEqual(sched.riven_due, 30.45)
        self.assertAlmostEqual(sched.riven_until, 38.0)
        sched.on_control({'type': 'riven-close'}, 31.0, signals)
        self.assertIsNone(sched.riven_mode)
        self.assertEqual(sched.riven_until, 0.0)

        sched.on_control({'type': 'riven-open', 'mode': 'reroll'}, 40.0, signals)
        self.assertEqual(sched.riven_mode, 'reroll')
        self.assertAlmostEqual(sched.riven_due, 40.6)
        self.assertAlmostEqual(sched.riven_until, 60.0)
        sched.on_control({'type': 'riven-close'}, 41.0, signals)
        self.assertIsNone(sched.riven_mode)

    def test_riven_reroll_localized_markers_and_close_detection(self):
        signals = Signals()
        for marker in (
            'Are you sure you want to cycle',
            '循环裂罅',
            '循環裂罅',
            '洗练裂罅',
            '洗練裂罅',
            '重洗裂罅',
            '你确定要循环',
            '你確定要循環',
            '/Lotus/Language/Mods/CycleRiven',
            '/Lotus/Language/Menu/CycleRiven',
        ):
            self.assertIn(marker, RIVEN_REROLL_MARKERS)
            sched = OcrScheduler(now=0.0)
            sched.on_log_line(f'Dialog::CreateOkCancel(description={marker})', 10.0, signals)
            self.assertEqual(sched.riven_mode, 'reroll', msg=marker)
            self.assertAlmostEqual(sched.riven_due, 10.6)

        # Chat HudVis drop clears active riven window immediately.
        sched = OcrScheduler(now=0.0)
        sched.on_log_line('ThemedDetailedPurchaseDialog.lua: PopulateInfo->/Lotus/StoreItems/Upgrades/Mods/Randomized/Foo', 10.0, signals)
        sched.on_log_line('ThemedDetailedPurchaseDialog.lua: DBG: HudVis 1', 10.1, signals)
        self.assertEqual(sched.riven_mode, 'chat')
        sched.on_log_line('ThemedDetailedPurchaseDialog.lua: DBG: HudVis 0', 10.5, signals)
        self.assertIsNone(sched.riven_mode)
        self.assertEqual(sched.riven_until, 0.0)

        # Reroll teardown markers close only when reroll is active.
        state = {}
        self.assertFalse(riven_screen_closed('123456 bytes of recycled effects', state))
        self.assertFalse(riven_screen_closed('NpcManager::ClearAgents() ReadyToCreateAgents = false', state))
        sched.on_log_line('OmegaRerollSelection.lua: Diorama setup', 20.0, signals)
        self.assertEqual(sched.riven_mode, 'reroll')
        sched.on_log_line('Sys [Info]: 4096 bytes of recycled effects', 21.0, signals)
        self.assertIsNone(sched.riven_mode)

        sched.on_log_line('Dialog::CreateOkCancel(description=循环裂罅)', 30.0, signals)
        self.assertEqual(sched.riven_mode, 'reroll')
        sched.on_log_line('NpcManager::ClearAgents() ReadyToCreateAgents = false', 31.0, signals)
        self.assertIsNone(sched.riven_mode)

    def test_hud_viewport_and_ultrawide_selection_and_reward_clustering(self):
        self.assertEqual(hud_viewport(1920, 1080), (0, 0, 1920, 1080))
        self.assertEqual(hud_viewport(1920, 1200), (0, 0, 1920, 1200))
        self.assertEqual(hud_viewport(1280, 960), (0, 0, 1280, 960))
        self.assertEqual(hud_viewport(1000, 1000), (0, 0, 1000, 1000))
        self.assertEqual(hud_viewport(3440, 1440), (440, 0, 2560, 1440))
        self.assertEqual(hud_viewport(5120, 1440), (1280, 0, 2560, 1440))

        # Ultrawide selection_title_ocr crops inside centered 16:9 HUD and maps coordinates back.
        cropped = []

        class FakeArray:
            def __getitem__(self, _key):
                return self
            def copy(self):
                return self

        class FakeUltrawideImage:
            width = 3440
            height = 1440
            def crop(self, box):
                cropped.append(box)
                return self
            def convert(self, _mode):
                return self

        fake_np = SimpleNamespace(asarray=lambda _img: FakeArray())
        def fake_engine(_arr):
            return [([[30, 50], [210, 50], [210, 95], [30, 95]], 'AXI RELICS', 0.97)], None

        with patch.dict(sys.modules, {'numpy': fake_np}):
            lines = selection_title_ocr(fake_engine, FakeUltrawideImage())

        self.assertEqual(cropped, [(440, 0, 1080, 316)])
        self.assertEqual(lines[0]['x'], 470)
        self.assertEqual(lines[0]['y'], 50)
        self.assertEqual(relic_selection_era(lines, 3440, 1440), 'Axi')
        # List item outside HUD top-left title region stays rejected on ultrawide.
        self.assertIsNone(relic_selection_era([line('Lith L1', x=1100, y=500, w=120, h=30)], 3440, 1440))

        # On 32:9 (5120x1440), adjacent reward cards separated by 180px stay distinct (vw=2560 -> 0.045*vw=115px).
        aliases = Aliases([
            dict(id='a', name='Fang Prime Handle'),
            dict(id='b', name='Forma Blueprint'),
        ])
        rows = [
            line('Fang Prime Handle', x=2100, y=500, w=140, h=28),
            line('Forma Blueprint', x=2280, y=505, w=140, h=28),
        ]
        cards = reward_cards(rows, aliases, 5120, 1440, menu_scale={'mode': 'full', 'percent': 100})
        self.assertEqual([c['itemId'] for c in cards], ['a', 'b'])

    def test_recognize_reward_frame_falls_back_to_alternate_scale(self):
        self.assertEqual(alternate_reward_scale({'mode': 'full', 'percent': 100}), {'mode': 'legacy', 'percent': 100})
        self.assertEqual(alternate_reward_scale({'mode': 'legacy', 'percent': 100}), {'mode': 'full', 'percent': 100})
        self.assertEqual(alternate_reward_scale({'mode': 'custom', 'percent': 80}), {'mode': 'full', 'percent': 100})

        aliases = Aliases([dict(id='forma', name='Forma Blueprint')])
        fake_image = SimpleNamespace(size=(2560, 1440), width=2560, height=1440)
        seen_modes = []

        def fake_reward_ocr(_engine, _img, settings):
            seen_modes.append(settings['mode'])
            if settings['mode'] == 'legacy':
                return [line('Forma Blueprint', x=900, y=600, w=180, h=30)]
            return []

        with patch('auto.reward_ocr', side_effect=fake_reward_ocr):
            lines, cards, used = recognize_reward_frame(None, fake_image, aliases, {'mode': 'full', 'percent': 100})
        self.assertEqual(seen_modes, ['full', 'legacy'])
        self.assertEqual([c['itemId'] for c in cards], ['forma'])
        self.assertEqual(used['mode'], 'legacy')
        self.assertEqual(len(lines), 1)

        # When primary pass succeeds, no fallback OCR pass runs.
        seen_modes.clear()
        with patch('auto.reward_ocr', side_effect=fake_reward_ocr):
            _, cards, used = recognize_reward_frame(None, fake_image, aliases, {'mode': 'legacy', 'percent': 100})
        self.assertEqual(seen_modes, ['legacy'])
        self.assertEqual([c['itemId'] for c in cards], ['forma'])
        self.assertEqual(used['mode'], 'legacy')

    def test_crop_riven_region_and_riven_ocr_maps_offsets_back(self):
        cropped_boxes = []

        class FakeArray:
            def __getitem__(self, _key):
                return self
            def copy(self):
                return self

        class FakeImage:
            def __init__(self, w, h):
                self.width, self.height = w, h
            def crop(self, box):
                cropped_boxes.append(box)
                return self
            def convert(self, _mode):
                return self

        _, ox, oy = crop_riven_region(FakeImage(1920, 1080), 'chat')
        self.assertEqual((ox, oy), (422, 64))
        self.assertEqual(cropped_boxes[-1], (422, 64, 1497, 1015))

        _, ox, oy = crop_riven_region(FakeImage(3440, 1440), 'reroll')
        self.assertEqual((ox, oy), (440 + int(0.06 * 2560), int(0.06 * 1440)))
        self.assertLessEqual(cropped_boxes[-1][2], 3440)
        self.assertLessEqual(cropped_boxes[-1][3], 1440)

        img = FakeImage(1920, 1080)
        same, ox, oy = crop_riven_region(img, None)
        self.assertIs(same, img)
        self.assertEqual((ox, oy), (0, 0))

        fake_np = SimpleNamespace(asarray=lambda _img: FakeArray())
        def fake_engine(_arr):
            return [([[10, 20], [210, 20], [210, 50], [10, 50]], 'Torid Visi-crita', 0.98)], None

        with patch.dict(sys.modules, {'numpy': fake_np}):
            lines = riven_ocr(fake_engine, FakeImage(1920, 1080), 'chat')
        self.assertEqual(lines[0]['x'], 432)
        self.assertEqual(lines[0]['y'], 84)

    def test_bow_limbs_wrapped_ocr_and_no_non_reward_fragment_hijack(self):
        aliases = Aliases([
            dict(id='ballistica', name='Ballistica Prime', zh='布里斯提卡 Prime', recipe={'parts': [
                {'itemId': 'b_bp'}, {'itemId': 'b_up'}, {'itemId': 'b_lo'},
            ]}),
            dict(id='b_bp', name='Blueprint', zh=''),
            dict(id='b_up', name='Upper Limb', zh='上弓臂'),
            dict(id='b_lo', name='Lower Limb', zh='下弓臂'),
            dict(id='daikyu', name='Daikyu Prime', zh='大久和弓 Prime', recipe={'parts': [
                {'itemId': 'd_bp'}, {'itemId': 'd_up'}, {'itemId': 'd_lo'},
            ]}),
            dict(id='d_bp', name='Blueprint', zh=''),
            dict(id='d_up', name='Upper Limb', zh='上弓臂'),
            dict(id='d_lo', name='Lower Limb', zh='下弓臂'),
            # Non-relic Archgun component whose bare zh name is literally '弓臂'
            dict(id='arch_limbs', name='Limbs', zh='弓臂'),
        ])
        # Standalone '弓臂' must never match a non-reward item.
        self.assertIsNone(aliases.exact_reward('弓臂'))
        self.assertEqual(reward_cards([line('弓臂', x=100, y=420)], aliases, 1000, 1000)[0]['itemId'], None)

        # Two-line wrapped bow limbs (including OCR typo 大 -> 天) resolve accurately.
        rows = [
            line('布里斯提卡 Prime 上', x=100, y=410, w=120, h=18),
            line('弓臂', x=145, y=430, w=30, h=18),
            line('天久和弓Prime下弓', x=400, y=410, w=120, h=18),
            line('臂', x=450, y=430, w=18, h=18),
        ]
        cards = reward_cards(rows, aliases, 1000, 1000, menu_scale={'mode': 'full', 'percent': 100})
        self.assertEqual([c['itemId'] for c in cards], ['b_up', 'd_lo'])

        # Even if OCR drops the 1-2 char wrapped tail, unique truncated prefixes recover cleanly,
        # while bare parent names remain safely unresolved.
        truncated = reward_cards([
            line('布里斯提卡Prime上', x=100, y=420, w=120, h=18),
            line('大久和弓Prime下弓', x=400, y=420, w=120, h=18),
            line('布里斯提卡 Prime', x=700, y=420, w=120, h=18),
        ], aliases, 1000, 1000, menu_scale={'mode': 'full', 'percent': 100})
        self.assertEqual([c['itemId'] for c in truncated], ['b_up', 'd_lo', None])

    def test_all_prime_relic_rewards_in_catalog_have_reward_aliases(self):
        import json
        root = Path(__file__).resolve().parent.parent
        catalog_path = root / 'desktop' / 'public' / 'catalog.json'
        relics_path = root / 'desktop' / 'public' / 'relic-catalog.json'
        catalog = json.loads(catalog_path.read_text(encoding='utf-8'))['items']
        relics = json.loads(relics_path.read_text(encoding='utf-8'))['items']
        aliases = Aliases(catalog)
        missing = []
        for relic in relics:
            for reward in relic.get('rewards', []):
                name = reward.get('name') or ''
                if 'Prime' in name and aliases.exact_reward(name) != reward['id']:
                    missing.append((reward['id'], name))
        self.assertEqual(missing, [])

    def test_selection_era_ignores_fissure_banner_and_closes_on_mission_confirm(self):
        self.assertIsNone(relic_selection_era([line('E Gate (金星) - 古纪 裂缝', x=20, y=30, w=220, h=32)], 1920, 1080))
        self.assertIsNone(relic_selection_era([line('Lith Fissure', x=20, y=30, w=160, h=32)], 1920, 1080))
        self.assertEqual(relic_selection_era([line('古纪遗物', x=20, y=30, w=140, h=32)], 1920, 1080), 'Lith')
        signals = Signals()
        sched = OcrScheduler(now=10.0)
        sched.on_control({'type': 'selection-open', 'era': 'Lith'}, 11.0, signals)
        self.assertIsNotNone(sched.selection_due)
        outcome = sched.on_log_line('60077.039 Script [Info]: MapRedux.lua: Confirm sector SolNode128_ActiveMission', 12.0, signals)
        self.assertEqual(outcome, 'relic-selection-ended')
        self.assertIsNone(sched.selection_due)
        self.assertGreaterEqual(sched.selection_next, 18.0)

    def test_reward_cards_collapses_single_card_duplicates_and_preserves_symmetric_radshare(self):
        aliases = Aliases([
            dict(id='vadarya', name='Vadarya Prime', zh='瓦德雅 Prime', recipe={'parts': [{'itemId': 'vadarya_barrel'}]}),
            dict(id='vadarya_barrel', name='Barrel', zh='枪管'),
        ])
        full = {'mode': 'full', 'percent': 100}

        same_slot = [
            line('瓦德雅 Prime 枪管', x=1130, y=640, w=295, h=44),
            line('瓦德雅 Prlme 枪管', x=1142, y=646, w=280, h=40),
        ]
        self.assertEqual([c['itemId'] for c in reward_cards(same_slot, aliases, 2560, 1440, menu_scale=full)], ['vadarya_barrel'])

        solo_with_echoes = [
            line('瓦德雅 Prime 枪管', x=1132, y=642, w=296, h=44),
            line('推荐【瓦德雅 Prime 枪管】', x=1950, y=640, w=320, h=36),
            line('瓦德雅 Prime 枪管', x=120, y=410, w=240, h=34),
            line('瓦德雅 Prime 枪管', x=1850, y=642, w=260, h=40),
        ]
        self.assertEqual([c['itemId'] for c in reward_cards(solo_with_echoes, aliases, 2560, 1440, menu_scale=full)], ['vadarya_barrel'])

        symmetric_two = [
            line('瓦德雅 Prime 枪管', x=932, y=642, w=296, h=44),
            line('瓦德雅 Prime 枪管', x=1332, y=642, w=296, h=44),
        ]
        self.assertEqual([c['itemId'] for c in reward_cards(symmetric_two, aliases, 2560, 1440, menu_scale=full)], ['vadarya_barrel', 'vadarya_barrel'])

    def test_archwing_markup_stripped_and_nested_part_aliases_resolve(self):
        aliases = Aliases([
            dict(
                id='odonata_prime',
                name='<ARCHWING> Odonata Prime',
                zh='<ARCHWING> 远古苍穹 Prime',
                recipe={'parts': [{'itemId': 'od_bp'}, {'itemId': 'od_harness'}]},
            ),
            dict(id='od_bp', name='<ARCHWING> Blueprint', zh=''),
            dict(id='od_harness', name='Harness', zh='外甲', recipe={'parts': [{'itemId': 'od_harness_bp'}]}),
            dict(id='od_harness_bp', name='Harness Blueprint', zh='外甲蓝图'),
            dict(id='imperator', name='Archwing Imperator', zh='凯旋将军'),
        ])
        self.assertEqual(aliases.exact('Odonata Prime'), 'odonata_prime')
        self.assertEqual(aliases.exact('远古苍穹 Prime'), 'odonata_prime')
        self.assertEqual(aliases.exact('Imperator'), 'imperator')
        self.assertEqual(aliases.exact_reward('Odonata Prime Blueprint'), 'od_bp')
        self.assertEqual(aliases.exact_reward('远古苍穹 Prime 蓝图'), 'od_bp')
        self.assertEqual(aliases.exact_reward('Odonata Prime Harness Blueprint'), 'od_harness_bp')

if __name__=='__main__': unittest.main()
