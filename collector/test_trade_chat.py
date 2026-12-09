import unittest
from trade_chat import candidates
class TradeChatTests(unittest.TestCase):
    def test_bilingual(self):
        for text in ['Hi! I want to buy [Ash Prime Set] for 45 platinum.', '我想购买【灰烬 Prime 一套】，45 白金']:
            row=candidates(text)[0]
            self.assertEqual(row['platinum'],45)
            self.assertEqual(row['status'],'pending')
    def test_not_completion(self):
        self.assertEqual(candidates('Trade completed 45'),[])
    def test_stable(self):
        text='want to sell [Ash] for 15 platinum'
        self.assertEqual(candidates(text),candidates(text))

    def test_quantity_ignores_item_names_and_gap_words(self):
        c1 = candidates('Hi! I want to buy: "Axi X2 Relic" for 15 platinum.')
        c2 = candidates('Hi! I want to buy: "Neo X12 Relic" for 25 platinum.')
        c3 = candidates('Hi! I want to buy: "Primed Continuity" max 10 for 120 platinum.')
        self.assertEqual(c1[0]['quantity'], 1)
        self.assertEqual(c2[0]['quantity'], 1)
        self.assertEqual(c3[0]['quantity'], 1)

        c4 = candidates('Hi! I want to buy: x3 "Axi X2 Relic" for 45 platinum.')
        c5 = candidates('Hi! I want to buy: "Axi X2 Relic" ×5 for 75 platinum.')
        c6 = candidates('Hi! I want to buy: "Arcane Energize" quantity: 2 for 800 platinum.')
        self.assertEqual(c4[0]['quantity'], 3)
        self.assertEqual(c5[0]['quantity'], 5)
        self.assertEqual(c6[0]['quantity'], 2)
