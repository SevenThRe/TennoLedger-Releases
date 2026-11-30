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
    OcrScheduler,
    RelicSelectionSession,
    Signals,
    Tail,
    inventory_observations,
    is_dark_frame,
    relic_selection_era,
    reward_cards,
    reward_screen_closed,
    reward_screen_visible,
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

if __name__=='__main__': unittest.main()
