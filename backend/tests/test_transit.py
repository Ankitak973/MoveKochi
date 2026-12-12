from datetime import datetime
from zipfile import ZipFile

import pytest

from app.config import IST
from app.transit import Network, Run, Timetable, add_document, import_gtfs


@pytest.fixture
def fixture_feed(tmp_path):
    path=tmp_path/"feed.zip"
    files={
        "agency":"agency_name,agency_url,agency_timezone\nTest,https://example.test,Asia/Kolkata",
        "stops":"stop_id,stop_name,stop_lat,stop_lon\na,Stop A,9.97,76.29\nb,Stop B,9.98,76.3",
        "routes":"route_id,route_type,route_short_name\nr,1,Test Metro",
        "trips":"route_id,service_id,trip_id\nr,service,ride",
        "stop_times":"trip_id,arrival_time,departure_time,stop_id,stop_sequence\nride,25:00:00,25:00:00,a,1\nride,25:07:00,25:07:00,b,2",
        "calendar_dates":"service_id,date,exception_type\nservice,20261205,1\nservice,20261206,2",
        "transfers":"from_stop_id,to_stop_id,transfer_type,min_transfer_time\na,b,2,250\nb,a,3,",
    }
    with ZipFile(path,"w") as archive:
        for name,content in files.items():
            archive.writestr(name+".txt",content)
    return path


def test_gtfs_calendars_exceptions_after_midnight_and_fares(tmp_path,fixture_feed):
    fare_path=tmp_path/"fares.json"
    fare_path.write_text('[{"route_id":"r","from_stop":"a","to_stop":"b","inr":25}]')
    result=import_gtfs(fixture_feed,"metro","Fixture","https://example.test",fare_path)
    network=Network()
    add_document(network,result)
    assert network.patterns[0].fares["metro:a>metro:b"]==25
    assert network.transfers["metro:a","metro:b"]==250 and network.transfers["metro:b","metro:a"] is None
    anchor=datetime(2026,12,6,0,57,tzinfo=IST)
    timetable=Timetable(network,anchor)
    at=int(anchor.timestamp())
    assert timetable.ride(0,0,1,at,False,900)==(at+180,at+600)
    assert timetable.ride(0,0,1,at+660,True,900)==(at+180,at+600)
    assert timetable.ride(0,0,1,at+86400,False,900) is None


def test_incompatible_mode_does_not_import(fixture_feed):
    with pytest.raises(ValueError,match="no usable"):
        import_gtfs(fixture_feed,"water","Fixture","https://example.test")


def test_typical_ride_uses_service_intervals_and_excludes_expired_calendars(fixture_feed):
    network = Network()
    add_document(network, import_gtfs(fixture_feed,"metro","Fixture","https://example.test"))
    first = network.patterns[0].runs[0]
    network.patterns[0].runs.append(Run(first.service,
                                      tuple(t + 600 for t in first.arrivals),
                                      tuple(t + 600 for t in first.departures)))
    anchor = datetime(2026,12,5,10,tzinfo=IST)
    at = int(anchor.timestamp())
    current = Timetable(network, anchor, estimate=True)
    assert current.typical_ride(0, 0, 1, at) == (at + 300, at + 720)
    assert current.typical_ride(0, 0, 1, at, hours=(6, 23)) is None
    next_day = Timetable(network, anchor.replace(day=6), estimate=True)
    assert next_day.typical_ride(0, 0, 1, at) is None
