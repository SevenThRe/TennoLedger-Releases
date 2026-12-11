"""Synthetic OCR geometry only; these tests do not establish game recognition."""
import json
from pathlib import Path
import tempfile
import unittest
from riven_capture import CaptureCatalog, capture_events

TORID = '/Lotus/Weapons/ClanTech/Bio/BioWeapon'
AMPREX = '/Lotus/Weapons/Corpus/LongGuns/ChainLightningGun/ChainLightningRifle'


def catalog():
    return CaptureCatalog([
        dict(id=TORID, name='Torid', zh='托里德'),
        dict(id=AMPREX, name='Amprex', zh='安培克斯'),
    ], [
        dict(slug='base_damage_/_melee_damage', name='Damage', zh='伤害'),
        dict(slug='critical_chance', name='Critical Chance', zh='暴击几率'),
        dict(slug='zoom', name='Zoom', zh='变焦'),
        dict(slug='multishot', name='Multishot', zh='多重射击'),
        dict(slug='fire_rate_/_attack_speed', name='Fire Rate / Attack Speed', zh='射速 / 攻击速度'),
    ])


def block(text, x=200, y=100, w=250, h=24, confidence=.98):
    return dict(text=text, x=x, y=y, w=w, h=h, confidence=confidence)


def card(x=200, chinese=False, name='Torid', damage=100):
    return [block(('托里德' if chinese else name) + ' Visi-crita', x, 100),
            block(f'+{damage}% ' + ('伤害' if chinese else 'Damage'), x, 180),
            block('+75.5% ' + ('暴击几率' if chinese else 'Critical Chance'), x, 220),
            block('−20.2% ' + ('变焦' if chinese else 'Zoom'), x, 260),
            block('MR: 12', x, 310, 120), block('Rank 8/8', x, 350, 120),
            block('Rerolls: 4', x, 390, 120)]


class RivenCaptureTests(unittest.TestCase):
    def test_bilingual_card_keeps_printed_values_and_explicit_metadata(self):
        for chinese in [False, True]:
            event = capture_events(card(chinese=chinese), 1600, 900, catalog(), 'chat', True)[0]
            self.assertEqual(event['evidence'], 'synthetic-ocr')
            self.assertEqual(event['mode'], 'single')
            item = event['cards'][0]
            self.assertEqual(item['weaponId'], TORID)
            self.assertEqual(item['weaponNameZh'], '托里德')
            self.assertEqual(item['rivenName'], 'Visi-crita')
            self.assertEqual([item[k] for k in ['masteryLevel', 'rank', 'rerolls']], [12, 8, 4])
            self.assertEqual(item['attributes'][2]['signedValue'], -20.2)
            self.assertNotIn('grade', item)
            self.assertNotIn('perfectness', item)

    def test_unknown_metadata_stays_null_without_zero_defaults_or_rank_inference(self):
        event = capture_events(card()[:4], 1600, 900, catalog(), synthetic=True)[0]
        item = event['cards'][0]
        self.assertEqual(event['mode'], 'unknown')
        self.assertIsNone(item['rank'])
        self.assertIsNone(item['masteryLevel'])
        self.assertIsNone(item['rerolls'])

    def test_same_frame_two_cards_compare_by_position_never_input_order(self):
        words = list(reversed(card(950, damage=145) + card(200)))
        event = capture_events(words, 1600, 900, catalog(), 'reroll', True)[0]
        self.assertEqual(event['mode'], 'comparison')
        self.assertEqual(event['comparisonEvidence'], 'explicit-hint')
        left, right = event['cards']
        self.assertEqual([left['side'], right['side']], ['left', 'right'])
        self.assertEqual(left['attributes'][0]['signedValue'], 100)
        self.assertEqual(right['attributes'][0]['signedValue'], 145)
        self.assertLess(left['bounds'][0], right['bounds'][0])

    def test_ui_anchors_are_required_without_a_current_reroll_hint(self):
        words = card(200) + card(950)
        event = capture_events(words, 1600, 900, catalog(), synthetic=True)[0]
        self.assertEqual(event['mode'], 'unknown')
        self.assertEqual(len(event['cards']), 1)
        self.assertIn('multiple-cards-mode-unconfirmed', event['warnings'])
        event = capture_events(words + [block('KEEP', 260, 500, 90), block('ACCEPT', 1020, 500, 90)], 1600, 900, catalog(), synthetic=True)[0]
        self.assertEqual(event['mode'], 'comparison')
        self.assertEqual(event['comparisonEvidence'], 'ui-anchors')

    def test_single_or_different_weapon_never_borrows_a_previous_card(self):
        first = capture_events(card(200) + card(950), 1600, 900, catalog(), 'reroll', True)[0]
        self.assertEqual(len(first['cards']), 2)
        second = capture_events(card(950), 1600, 900, catalog(), 'reroll', True)[0]
        self.assertEqual(second['mode'], 'single')
        self.assertEqual(len(second['cards']), 1)
        self.assertIn('comparison-pair-incomplete', second['warnings'])
        different = capture_events(card(200) + card(950, name='Amprex'), 1600, 900, catalog(), 'reroll', True)[0]
        self.assertNotEqual(different['mode'], 'comparison')

    def test_word_boxes_decimal_comma_and_low_confidence_are_bounded(self):
        words = [block('Torid Visi-crita'), block('+98,5%', 200, 180, 80), block('Multishot', 290, 180, 130), block('+75.5% Critical Chance', 200, 220)]
        event = capture_events(words, 1600, 900, catalog(), 'chat', True)[0]
        self.assertEqual(event['cards'][0]['attributes'][0]['signedValue'], 98.5)
        words[2]['confidence'] = .72
        self.assertEqual(capture_events(words, 1600, 900, catalog()), [])

    def test_privacy_keeps_only_card_words_not_surrounding_chat_or_credentials(self):
        words = card() + [block('User123 WTS session token PRIVATE', 100, 600, 350), block('https://example.test/private', 200, 440, 300), block('MR 20 username@example.test', 200, 430, 300)]
        event = capture_events(words, 1600, 900, catalog(), 'chat', True)[0]
        encoded = json.dumps(event)
        self.assertNotIn('PRIVATE', encoded)
        self.assertNotIn('example.test', encoded)
        self.assertNotIn('User123', encoded)
        self.assertEqual(event['cards'][0]['masteryLevel'], 12)
        self.assertTrue(all(b['y'] < 430 for b in event['cards'][0]['rawBlocks']))

    def test_ambiguity_malformed_bounds_and_oversized_inputs_never_emit(self):
        self.assertEqual(capture_events([block('Torid Visi-crita')] * 513, 1600, 900, catalog()), [])
        self.assertEqual(capture_events(card(), float('nan'), 900, catalog()), [])
        ambiguous = CaptureCatalog([dict(id=TORID, name='Same'), dict(id=AMPREX, name='Same')], [dict(slug='damage', name='Damage'), dict(slug='zoom', name='Zoom')])
        self.assertEqual(capture_events([block('Same Crita'), block('+100% Damage', y=180), block('-10% Zoom', y=220)], 1600, 900, ambiguous), [])
        words = card()[:4] + [block('+150% Damage', y=280)]
        self.assertEqual(capture_events(words, 1600, 900, catalog()), [])
        words = card()[:4]
        words[0]['x'] = -1
        self.assertEqual(capture_events(words, 1600, 900, catalog()), [])

    def test_public_catalog_export_is_self_contained_and_has_no_inventory_fields(self):
        root = Path(__file__).resolve().parents[1]
        actual = CaptureCatalog.from_files(root/'desktop/public/riven-catalog.json', root/'desktop/public/catalog.json', root/'desktop/src/rivenLocalization.ts')
        data = actual.as_dict()
        self.assertGreater(len(data['weapons']), 400)
        torid = next(w for w in data['weapons'] if w['id'] == TORID)
        self.assertEqual(torid['zh'], '托里德')
        self.assertNotIn('goodRolls', torid)
        self.assertNotIn('omegaAtt', torid)
        self.assertNotIn('counts', data)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'recognition.json'
            path.write_text(json.dumps(data), encoding='utf-8')
            restored = CaptureCatalog.from_files(path)
            result = capture_events(card(chinese=True), 1600, 900, restored, 'chat', True)[0]
            self.assertEqual(result['cards'][0]['weaponId'], TORID)

    def test_chinese_and_unicode_riven_suffixes_inline_and_wrapped_reject_noise(self):
        # Inline Chinese hyphenated suffix
        inline = [
            block('托里德 维斯-克里塔', 200, 100),
            block('+120% 伤害', 200, 180),
            block('+80% 暴击几率', 200, 220),
        ]
        event = capture_events(inline, 1600, 900, catalog(), 'chat', True)[0]
        self.assertEqual(event['cards'][0]['weaponId'], TORID)
        self.assertEqual(event['cards'][0]['rivenName'], '维斯-克里塔')

        # No-space Chinese weapon + suffix
        compact = [
            block('托里德维斯塔', 200, 100),
            block('+120% 伤害', 200, 180),
            block('+80% 暴击几率', 200, 220),
        ]
        event = capture_events(compact, 1600, 900, catalog(), 'chat', True)[0]
        self.assertEqual(event['cards'][0]['rivenName'], '维斯塔')

        # Wrapped Chinese suffix on second line
        wrapped = [
            block('托里德', 200, 100),
            block('维斯-克里塔', 200, 130),
            block('+120% 伤害', 200, 180),
            block('+80% 暴击几率', 200, 220),
        ]
        event = capture_events(wrapped, 1600, 900, catalog(), 'chat', True)[0]
        self.assertEqual(event['cards'][0]['rivenName'], '维斯-克里塔')

        # Digits, punctuation noise, and UI junk are rejected as suffixes
        for bad_title in ['托里德 1234', '托里德 Visi-123', '托里德 保留', '托里德 !!!']:
            bad = [
                block(bad_title, 200, 100),
                block('+120% 伤害', 200, 180),
                block('+80% 暴击几率', 200, 220),
            ]
            self.assertEqual(capture_events(bad, 1600, 900, catalog(), 'chat', True), [])

    def test_attribute_strips_bow_and_chinese_2x_multiplier_notes(self):
        cases = [
            ('+60% Fire Rate (x2 for bows)', 'fire_rate_/_attack_speed', 60.0),
            ('+150% Critical Chance (x2 for heavy attacks)', 'critical_chance', 150.0),
            ('+150% 暴击几率（重击时为2倍）', 'critical_chance', 150.0),
            ('+150% 暴击几率 (重击为2倍)', 'critical_chance', 150.0),
            ('+60% 射速（弓箭为2倍）', 'fire_rate_/_attack_speed', 60.0),
            ('+60% 射速 (弓箭为2倍)', 'fire_rate_/_attack_speed', 60.0),
        ]
        for stat_text, expected_slug, expected_val in cases:
            words = [
                block('Torid Visi-crita', 200, 100),
                block(stat_text, 200, 180),
                block('-20% Zoom', 200, 220),
            ]
            events = capture_events(words, 1600, 900, catalog(), 'chat', True)
            self.assertEqual(len(events), 1, msg=stat_text)
            attr = events[0]['cards'][0]['attributes'][0]
            self.assertEqual(attr['slug'], expected_slug, msg=stat_text)
            self.assertEqual(attr['signedValue'], expected_val, msg=stat_text)

    def test_stat_ocr_typo_normalization_in_numeric_and_label_slots(self):
        cat = CaptureCatalog([
            dict(id=TORID, name='Torid', zh='托里德'),
        ], [
            dict(slug='base_damage_/_melee_damage', name='Damage', zh='伤害'),
            dict(slug='critical_chance', name='Critical Chance', zh='暴击几率'),
            dict(slug='multishot', name='Multishot', zh='多重射击'),
            dict(slug='zoom', name='Zoom', zh='变焦'),
            dict(slug='damage_vs_grineer', name='Damage to Grineer', zh='对 Grineer 伤害'),
        ])
        words = [
            block('Torid Visi-crita', 200, 100),
            block('+12g% Damage', 200, 180),
            block('+85.l% Critical Chance', 200, 220),
            block('x1.45 Damage t0 Grineer', 200, 260),
            block('–20.2% Zoom', 200, 300),
        ]
        events = capture_events(words, 1600, 900, cat, 'chat', True)
        self.assertEqual(len(events), 1)
        attrs = {a['slug']: a['signedValue'] for a in events[0]['cards'][0]['attributes']}
        self.assertEqual(attrs, {
            'base_damage_/_melee_damage': 129.0,
            'critical_chance': 85.1,
            'damage_vs_grineer': 1.45,
            'zoom': -20.2,
        })
        # Em-dash works too, and thousands-separator numbers remain rejected.
        em_words = [
            block('Torid Visi-crita', 200, 100),
            block('+100% Damage', 200, 180),
            block('—15% Zoom', 200, 220),
        ]
        em_events = capture_events(em_words, 1600, 900, cat, 'chat', True)
        self.assertEqual(em_events[0]['cards'][0]['attributes'][1]['signedValue'], -15.0)
        bad_thousands = [
            block('Torid Visi-crita', 200, 100),
            block('+1,234% Damage', 200, 180),
            block('-10% Zoom', 200, 220),
        ]
        self.assertEqual(capture_events(bad_thousands, 1600, 900, cat, 'chat', True), [])

    def test_prime_only_weapon_edge_aliases_respect_catalog_and_ambiguity(self):
        reaper_id = '/Lotus/Weapons/Tenno/Melee/Scythe/ReaperWeapon'
        euphona_id = '/Lotus/Weapons/Tenno/Pistols/AllNew1hSG/AllNew1hSG'
        gotva_id = '/Lotus/Weapons/Grineer/LongGuns/GrnOrokinRifle/GrnOrokinRifleWeapon'
        attrs = [
            dict(slug='base_damage_/_melee_damage', name='Damage', zh='伤害'),
            dict(slug='critical_chance', name='Critical Chance', zh='暴击几率'),
        ]
        cat = CaptureCatalog([
            dict(id=reaper_id, name='Reaper Prime', zh='收割者 Prime'),
            dict(id=euphona_id, name='Euphona Prime', zh='悦音 Prime'),
            dict(id=gotva_id, name='Gotva Prime', zh='骨葬 Prime'),
        ], attrs)
        for title, expected_id in [
            ('Reaper Visi-crita', reaper_id),
            ('收割者 维斯塔', reaper_id),
            ('Euphona Crita-sati', euphona_id),
            ('Gotva Visi-acri', gotva_id),
        ]:
            words = [block(title, 200, 100), block('+100% Damage', 200, 180), block('+80% Critical Chance', 200, 220)]
            events = capture_events(words, 1600, 900, cat, 'chat', True)
            self.assertEqual(len(events), 1, msg=title)
            self.assertEqual(events[0]['cards'][0]['weaponId'], expected_id, msg=title)

        # Without those weapons in catalog, aliases are not invented.
        absent = CaptureCatalog([dict(id=TORID, name='Torid')], attrs)
        words = [block('Reaper Visi-crita', 200, 100), block('+100% Damage', 200, 180), block('+80% Critical Chance', 200, 220)]
        self.assertEqual(capture_events(words, 1600, 900, absent, 'chat', True), [])

        # Ambiguous Prime entries do not register a base alias.
        ambiguous = CaptureCatalog([
            dict(id=reaper_id, name='Reaper Prime'),
            dict(id=gotva_id, name='Reaper Prime'),
        ], attrs)
        self.assertEqual(capture_events(words, 1600, 900, ambiguous, 'chat', True), [])

        # Existing explicit base weapon alias is never overwritten.
        explicit_base_id = '/Lotus/Weapons/Tenno/Melee/Scythe/CustomReaper'
        with_base = CaptureCatalog([
            dict(id=reaper_id, name='Reaper Prime'),
            dict(id=explicit_base_id, name='Reaper'),
        ], attrs)
        events = capture_events(words, 1600, 900, with_base, 'chat', True)
        self.assertEqual(events[0]['cards'][0]['weaponId'], explicit_base_id)

    def test_bounded_fuzzy_attribute_matching_never_fuzzy_substitutes_weapons(self):
        cat = CaptureCatalog([
            dict(id=TORID, name='Torid', zh='托里德'),
        ], [
            dict(slug='base_damage_/_melee_damage', name='Damage', zh='伤害'),
            dict(slug='critical_chance', name='Critical Chance', zh='暴击几率'),
            dict(slug='critical_damage', name='Critical Damage', zh='暴击伤害'),
            dict(slug='multishot', name='Multishot', zh='多重射击'),
            dict(slug='damage_vs_grineer', name='Damage to Grineer', zh='对 Grineer 伤害'),
            dict(slug='zoom', name='Zoom', zh='变焦'),
        ])
        fuzzy_stats = [
            block('Torid Visi-crita', 200, 100),
            block('+120% Critlcal Chance', 200, 180),
            block('+80% Multlshot', 200, 220),
            block('+45% Damage to Grlneer', 200, 260),
        ]
        events = capture_events(fuzzy_stats, 1600, 900, cat, 'chat', True)
        self.assertEqual(len(events), 1)
        self.assertEqual(
            [a['slug'] for a in events[0]['cards'][0]['attributes']],
            ['critical_chance', 'multishot', 'damage_vs_grineer'],
        )

        # Short or low-similarity stat typos stay rejected.
        bad_stat = [
            block('Torid Visi-crita', 200, 100),
            block('+120% Damage', 200, 180),
            block('-20% Zoon', 200, 220),
        ]
        self.assertEqual(capture_events(bad_stat, 1600, 900, cat, 'chat', True), [])

        # Misspelled weapons are NEVER fuzzy-substituted.
        bad_weapon = [
            block('Toriid Visi-crita', 200, 100),
            block('+120% Damage', 200, 180),
            block('+80% Critical Chance', 200, 220),
        ]
        self.assertEqual(capture_events(bad_weapon, 1600, 900, cat, 'chat', True), [])

    def test_synthetic_comparison_fixture_matches_expected_event_contract(self):
        import json
        import pathlib

        repo_root = pathlib.Path(__file__).resolve().parent.parent
        fixture_words = json.loads(
            (repo_root / 'collector' / 'fixtures' / 'riven-capture-synthetic.json').read_text(encoding='utf-8')
        )
        expected = json.loads(
            (repo_root / 'collector' / 'fixtures' / 'riven-capture-synthetic-event.json').read_text(encoding='utf-8')
        )
        catalog_data = json.loads(
            (repo_root / 'desktop' / 'public' / 'riven-capture-catalog.json').read_text(encoding='utf-8')
        )
        cat = CaptureCatalog(catalog_data['weapons'], catalog_data['attributes'])
        events = capture_events(fixture_words, 1600, 900, cat, 'reroll', True)
        self.assertEqual(len(events), 1)
        event = events[0]
        self.assertEqual(event['type'], expected['type'])
        self.assertEqual(event['mode'], expected['mode'])
        self.assertEqual(len(event['cards']), len(expected['cards']))
        for actual_card, expected_card in zip(event['cards'], expected['cards']):
            self.assertEqual(actual_card['side'], expected_card['side'])
            self.assertEqual(actual_card['weaponId'], expected_card['weaponId'])
            self.assertEqual(actual_card['weaponName'], expected_card['weaponName'])
            self.assertEqual(
                [(a['slug'], a['signedValue']) for a in actual_card['attributes']],
                [(a['slug'], a['signedValue']) for a in expected_card['attributes']],
            )

    def test_archwing_markup_tags_stripped_and_prefix_aliases_indexed(self):
        cat = CaptureCatalog([
            dict(
                id='/Lotus/Weapons/Archwing/Larkspur',
                name='<ARCHWING> Larkspur',
                zh='<ARCHWING> 翠雀',
                aliases=['<ARCHWING> Larkspur Prime'],
            ),
            dict(
                id='/Lotus/Weapons/Archwing/Imperator',
                name='Archwing Imperator',
                zh='凯旋将军',
            ),
        ], [
            dict(slug='damage', name='Damage', zh='伤害'),
            dict(slug='multishot', name='Multishot', zh='多重射击'),
        ])
        self.assertEqual(cat.weapons['/Lotus/Weapons/Archwing/Larkspur']['name'], 'Larkspur')
        self.assertEqual(cat.weapons['/Lotus/Weapons/Archwing/Larkspur']['zh'], '翠雀')
        events = capture_events([
            block('Larkspur Visi-sati', 200, 100),
            block('+120% Damage', 200, 180),
            block('+80% Multishot', 200, 220),
        ], 1600, 900, cat, 'chat', True)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]['cards'][0]['weaponId'], '/Lotus/Weapons/Archwing/Larkspur')
        self.assertEqual(events[0]['cards'][0]['weaponName'], 'Larkspur')

        imp_events = capture_events([
            block('Imperator Visi-sati', 200, 100),
            block('+120% Damage', 200, 180),
            block('+80% Multishot', 200, 220),
        ], 1600, 900, cat, 'chat', True)
        self.assertEqual(len(imp_events), 1)
        self.assertEqual(imp_events[0]['cards'][0]['weaponId'], '/Lotus/Weapons/Archwing/Imperator')


if __name__ == '__main__':
    unittest.main()
