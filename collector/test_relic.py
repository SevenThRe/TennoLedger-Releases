import unittest
from relic import fuzzy_match_aliases, match_item, normalize, parse_quantity_prefix

class MatchingTests(unittest.TestCase):
    def test_multilingual_stable_id(self):
        catalog = [{'id':'test-item', 'names':{'zh-CN':['测试 Prime 蓝图'], 'en':['Test Prime Blueprint']}}]
        self.assertEqual(match_item('测试 PRIME 蓝图', catalog)['itemId'], 'test-item')
        self.assertEqual(match_item('Test Prime Blueprint', catalog)['itemId'], 'test-item')
    def test_ambiguous_and_unknown(self):
        catalog = [{'id':x,'names':{'en':['same name']}} for x in ['a','b']]
        self.assertIsNone(match_item('same name', catalog)['itemId'])
        self.assertIsNone(match_item('', catalog)['itemId'])
        self.assertIsNone(match_item('unrelated', catalog)['itemId'])
    def test_unicode(self):
        self.assertEqual(normalize('ＰＲＩＭＥ 蓝图'), 'prime蓝图')
    def test_quantity_prefix_and_match_item_preserves_quantity(self):
        self.assertEqual(parse_quantity_prefix('2x Forma Blueprint'), (2, 'Forma Blueprint'))
        self.assertEqual(parse_quantity_prefix('2 x Forma 蓝图'), (2, 'Forma 蓝图'))
        self.assertEqual(parse_quantity_prefix('2 × Forma Blueprint'), (2, 'Forma Blueprint'))
        self.assertEqual(parse_quantity_prefix('Forma Blueprint'), (1, 'Forma Blueprint'))
        catalog = [{'id': 'forma', 'names': {'en': ['Forma Blueprint'], 'zh-CN': ['Forma 蓝图']}}]
        matched = match_item('2x Forma Blueprint', catalog)
        self.assertEqual(matched['itemId'], 'forma')
        self.assertEqual(matched['quantity'], 2)
    def test_fuzzy_match_aliases_handles_typos_and_ambiguity_margin(self):
        alias_map = {
            'fangprimeblueprint': {'fang_bp'},
            'fangprimeblade': {'fang_blade'},
            'fangprimehandle': {'fang_handle'},
        }
        hit = fuzzy_match_aliases('Fanq Prime Blueprlnt', alias_map)
        self.assertIsNotNone(hit)
        self.assertEqual(hit[0], 'fang_bp')
        self.assertGreaterEqual(hit[1], 0.86)
        self.assertIsNone(fuzzy_match_aliases('Completely Unknown Item', alias_map))
        ambiguous = {'sameprimeblueprint': {'a', 'b'}}
        self.assertIsNone(fuzzy_match_aliases('Same Prime Blueprlnt', ambiguous))

if __name__ == '__main__':
    unittest.main()
