import os
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from trip_planner import TripRequest, generate_trip_outfits


class TripPlannerTests(unittest.TestCase):
    def setUp(self):
        self.trip = TripRequest(
            destination='Paris', days=3, style='Casual', openDays=[2, 3],
            items=[{'name': 'Linen trousers', 'category': 'bottoms', 'color': 'cream'}],
        )

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test-key', 'GEMINI_MODEL': 'gemini-test'})
    @patch('trip_planner.requests.post')
    def test_planner_rejects_missing_days_and_unknown_pieces(self, post):
        def look(day, piece=1):
            return f'{{"day":{day},"title":"City look","note":"Pack light","pieces":[{piece}]}}'

        def reply(*looks):
            post.return_value = Mock(status_code=200)
            post.return_value.json.return_value = {
                'candidates': [{'content': {'parts': [{'text': '{"outfits":[' + ','.join(looks) + ']}'}]}}],
            }

        reply(look(2), look(3))
        self.assertEqual([outfit.day for outfit in generate_trip_outfits(self.trip).outfits], [2, 3])
        self.assertEqual(post.call_args.kwargs['headers']['x-goog-api-key'], 'test-key')
        for looks in [(look(2),), (look(2), look(3, 2)), (look(2), look(2))]:
            with self.subTest(looks=looks):
                reply(*looks)
                with self.assertRaises(HTTPException) as failure:
                    generate_trip_outfits(self.trip)
                self.assertEqual(failure.exception.status_code, 502)
