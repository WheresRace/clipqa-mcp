# Study tables

Written by `npm run study` on 2026-12-26. Ranges are 95% Wilson intervals.

| Measure | Result |
|---|---|
| Oddities found | 88.9% (84.3% to 92.3%) |
| Named with the right kind | 30.5% (25.0% to 36.5%) |
| Clean clips with a false alarm | 42.5% (34.0% to 51.4%) |
| Oddity clips with an extra, unrelated issue | 21.8% (17.1% to 27.4%) |
| Found at the exact first frame | 82.9% (77.3% to 87.3%) |
| Found within one frame | 86.1% (80.9% to 90.1%) |
| Found without the look-back loop | 89.3% (84.8% to 92.6%) |
| False alarms without the look-back loop | 42.5% (34.0% to 51.4%) |
| Found by the v0.4 detectors | 36.2% (30.4% to 42.4%) |
| False alarms of the v0.4 detectors | 53.3% (44.4% to 62.0%) |
| On a screenshot taken every second | 17.7% (13.4% to 23.0%) |
| On one of four screenshots a second | 53.1% (46.8% to 59.3%) |
| Found after H.264 compression (11 files) | 81.8% (52.3% to 94.9%) |
| False alarms after H.264 compression (5 files) | 40.0% (11.8% to 76.9%) |

| Kind | Clips | Found | Named correctly | v0.4 found |
|---|---:|---:|---:|---:|
| flash | 8 | 100.0% | 62.5% | 62.5% |
| noise | 8 | 100.0% | 87.5% | 25.0% |
| bars | 11 | 100.0% | 36.4% | 54.5% |
| exposure | 16 | 100.0% | 25.0% | 25.0% |
| shake | 2 | 100.0% | 100.0% | 0.0% |
| tint | 14 | 100.0% | 35.7% | 21.4% |
| duplicate | 14 | 100.0% | 0.0% | 35.7% |
| strobe | 4 | 100.0% | 75.0% | 75.0% |
| missing-texture | 3 | 100.0% | 100.0% | 100.0% |
| spin | 2 | 100.0% | 0.0% | 50.0% |
| zoom | 2 | 100.0% | 0.0% | 50.0% |
| tear | 1 | 100.0% | 100.0% | 0.0% |
| recolour | 16 | 93.8% | 18.8% | 37.5% |
| blink | 32 | 93.8% | 31.3% | 31.3% |
| corrupt | 9 | 88.9% | 77.8% | 44.4% |
| flicker | 21 | 85.7% | 23.8% | 47.6% |
| jump | 7 | 85.7% | 85.7% | 42.9% |
| line | 14 | 78.6% | 50.0% | 28.6% |
| displaced | 21 | 76.2% | 0.0% | 33.3% |
| blur | 8 | 75.0% | 12.5% | 37.5% |
| dropout | 7 | 71.4% | 14.3% | 28.6% |
| zfight | 7 | 71.4% | 0.0% | 28.6% |
| resize | 10 | 70.0% | 0.0% | 20.0% |
| pixelated | 3 | 66.7% | 0.0% | 33.3% |
| cut-off | 3 | 66.7% | 0.0% | 33.3% |

| Strength | Clips | Found | Named correctly | v0.4 found |
|---|---:|---:|---:|---:|
| strong | 108 | 90.7% | 35.2% | 40.7% |
| clear | 85 | 89.4% | 24.7% | 35.3% |
| faint | 50 | 84.0% | 30.0% | 28.0% |

| Length | Clips | Found | Named correctly | v0.4 found |
|---|---:|---:|---:|---:|
| always | 1 | 100.0% | 100.0% | 100.0% |
| 1f | 56 | 91.1% | 33.9% | 30.4% |
| long | 69 | 89.9% | 37.7% | 44.9% |
| short | 68 | 89.7% | 22.1% | 39.7% |
| 2-3f | 49 | 83.7% | 26.5% | 24.5% |

| Scene | Clips | Found | Named correctly | v0.4 found |
|---|---:|---:|---:|---:|
| still | 82 | 98.8% | 39.0% | 82.9% |
| objects | 80 | 93.8% | 32.5% | 8.8% |
| camera | 81 | 74.1% | 19.8% | 16.0% |

| Size | Clips | Found | Named correctly | v0.4 found |
|---|---:|---:|---:|---:|
| full | 38 | 97.4% | 65.8% | 42.1% |
| large | 61 | 95.1% | 21.3% | 42.6% |
| medium | 68 | 94.1% | 23.5% | 33.8% |
| small | 54 | 77.8% | 29.6% | 29.6% |
| tiny | 22 | 68.2% | 18.2% | 31.8% |
