# Paired generated scenes

Four examples per family, 128 injected stretches and 96 untouched stretches. Both versions received the same decoded evidence. [Anonymous rows](synthetic.csv)

| Measure | 0.5.0 | Updated scanner | High sensitivity |
|---|---|---|---|
| Matched injected fault | 117/128 - 91.4% (85.3% to 95.1%) | 105/128 - 82.0% (74.5% to 87.7%) | 117/128 - 91.4% (85.3% to 95.1%) |
| Correct family | 51/128 - 39.8% (31.8% to 48.5%) | 52/128 - 40.6% (32.5% to 49.3%) | 52/128 - 40.6% (32.5% to 49.3%) |
| Matched at exact first frame | 100/128 - 78.1% (70.2% to 84.4%) | 95/128 - 74.2% (66.0% to 81.0%) | 102/128 - 79.7% (71.9% to 85.7%) |
| Extra report in injected stretch | 8/128 - 6.3% (3.2% to 11.8%) | 4/128 - 3.1% (1.2% to 7.8%) | 10/128 - 7.8% (4.3% to 13.8%) |
| Untouched stretch flagged | 36/96 - 37.5% (28.5% to 47.5%) | 32/96 - 33.3% (24.7% to 43.2%) | 37/96 - 38.5% (29.4% to 48.5%) |

These descriptive 95% Wilson intervals treat stretches as independent. Stretches may overlap within a recording. High sensitivity was added after the initial comparison, so its results are exploratory. The baseline uses the model and thresholds from commit f651a0e6983150dd2b070b3f0a0de2ab9a49b4a3. See [method and limitations](../STUDY.md).
