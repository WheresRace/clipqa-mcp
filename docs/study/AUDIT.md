# Paired recording study

40 recordings, 146 injected stretches and 75 untouched stretches. Both versions received the same decoded evidence. [Anonymous rows](audit.csv)

| Measure | 0.5.0 | Updated scanner | High sensitivity |
|---|---|---|---|
| Matched injected fault | 136/146 - 93.2% (87.9% to 96.2%) | 122/146 - 83.6% (76.7% to 88.7%) | 138/146 - 94.5% (89.6% to 97.2%) |
| Correct family | 35/146 - 24.0% (17.8% to 31.5%) | 45/146 - 30.8% (23.9% to 38.7%) | 49/146 - 33.6% (26.4% to 41.6%) |
| Matched at exact first frame | 77/146 - 52.7% (44.7% to 60.7%) | 89/146 - 61.0% (52.9% to 68.5%) | 99/146 - 67.8% (59.9% to 74.8%) |
| Extra report in injected stretch | 80/146 - 54.8% (46.7% to 62.6%) | 56/146 - 38.4% (30.9% to 46.4%) | 81/146 - 55.5% (47.4% to 63.3%) |
| Untouched stretch flagged | 50/75 - 66.7% (55.4% to 76.3%) | 40/75 - 53.3% (42.2% to 64.2%) | 50/75 - 66.7% (55.4% to 76.3%) |

These descriptive 95% Wilson intervals treat stretches as independent. Stretches may overlap within a recording. High sensitivity was added after the initial comparison, so its results are exploratory. The baseline uses the model and thresholds from commit f651a0e6983150dd2b070b3f0a0de2ab9a49b4a3. See [method and limitations](../STUDY.md).
