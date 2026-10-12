# Retrieval evaluation

- Date: 2026-10-12 19:49 UTC
- Embedder: `vertex`
- Knowledge base: 564 chunks from 13 sources
- Questions: 28, top-k = 5

| Questions | n | hit@1 | hit@5 | MRR |
|---|---|---|---|---|
| all | 28 | 0.82 | 0.89 | 0.85 |
| clinical wording | 16 | 0.88 | 0.94 | 0.91 |
| patient wording | 12 | 0.75 | 0.83 | 0.77 |

## Per question

| id | question | first correct rank | retrieved sources (best first) |
|---|---|---|---|
| q01 | Is early motion better than delayed motion after arthroscopic rotator cuff repair? | 1 | **bmc2023_early_vs_delayed**, **chen2015_ijcem**, **bmc2023_early_vs_delayed**, **chen2015_ijcem**, **bmc2023_early_vs_delayed** |
| q02 | Does starting exercises early increase the risk of the repaired tendon tearing again? | 1 | **yi2015_sports_health**, **thigpen2016_asset**, **bmc2023_early_vs_delayed**, **yi2015_sports_health**, **thigpen2016_asset** |
| q03 | What are the risk factors for shoulder stiffness after rotator cuff surgery? | 1 | **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness** |
| q04 | Does diabetes make shoulder stiffness after rotator cuff repair more likely? | 1 | **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness** |
| q05 | How reliable are goniometer measurements of shoulder range of motion? | 1 | **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry** |
| q06 | How much measurement error should we expect when measuring external rotation between two raters? | 1 | **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry** |
| q07 | Does a digital home exercise program work as well as conventional physical therapy after rotator cuff repair? | 1 | **correia2022_digital_rct**, **correia2022_digital_rct**, **correia2022_digital_rct**, **correia2022_digital_rct**, **correia2022_digital_rct** |
| q08 | How long do I need to wear the sling with the abduction pillow after surgery? | 2 | cho2022_stiffness, **mgh_large_massive_protocol**, **norberg2023_standard_protocol**, **norberg2023_massive_protocol**, vandermeijden2012_ijspt |
| q09 | What extra precautions apply after repair of a large or massive rotator cuff tear? | 1 | **mgh_large_massive_protocol**, **mgh_large_massive_protocol**, **mgh_large_massive_protocol**, **mgh_large_massive_protocol**, **mgh_large_massive_protocol** |
| q10 | When should I call my surgeon about fever or numbness after shoulder surgery? | miss | cho2022_stiffness, cho2022_stiffness, thigpen2016_asset, cho2022_stiffness, cho2022_stiffness |
| q11 | Is continuous passive motion better than manual therapy after rotator cuff repair? | 1 | **yi2015_sports_health**, **yi2015_sports_health**, **yi2015_sports_health**, **yi2015_sports_health**, **yi2015_sports_health** |
| q12 | When can strengthening exercises for the rotator cuff begin after repair? | 1 | **thigpen2016_asset**, **thigpen2016_asset**, **thigpen2016_asset**, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt** |
| q13 | How does the repaired tendon heal over the first weeks and months after surgery? | 1 | **vandermeijden2012_ijspt**, aoj2023_stiffness, **vandermeijden2012_ijspt**, aoj2023_stiffness, aoj2023_stiffness |
| q14 | When can I move from active-assisted to active range of motion exercises? | 1 | **vandermeijden2012_ijspt**, **thigpen2016_asset**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, **thigpen2016_asset** |
| q15 | flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain | 1 | **thigpen2016_asset**, **thigpen2016_asset**, **norberg2023_standard_protocol**, **thigpen2016_asset**, correia2022_digital_rct |
| q16 | external rotation exercise after rotator cuff repair; phase 2; range of motion decreased since last session; moderate pain during exercise | 1 | **thigpen2016_asset**, **thigpen2016_asset**, **thigpen2016_asset**, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt** |
| p01 | My shoulder feels tight and stuck a few weeks after the operation. Is that normal? | 1 | **cho2022_stiffness**, thigpen2016_asset, **cho2022_stiffness**, **cho2022_stiffness**, **aoj2023_stiffness** |
| p02 | When am I allowed to lift my arm above my head by myself? | 1 | **thigpen2016_asset**, cho2022_stiffness, **thigpen2016_asset**, **thigpen2016_asset**, **thigpen2016_asset** |
| p03 | How long do I have to keep my arm strapped up in the brace? | 1 | **norberg2023_standard_protocol**, **norberg2023_massive_protocol**, cho2022_stiffness, **thigpen2016_asset**, **thigpen2016_asset** |
| p04 | Is it safer to wait longer before moving my arm so the stitches hold? | 1 | **chen2015_ijcem**, **bmc2023_early_vs_delayed**, **chen2015_ijcem**, **thigpen2016_asset**, **chen2015_ijcem** |
| p05 | Can an app with exercise videos at home replace going to the physio clinic? | 1 | **correia2022_digital_rct**, **correia2022_digital_rct**, **correia2022_digital_rct**, **correia2022_digital_rct**, **correia2022_digital_rct** |
| p06 | I have sugar diabetes. Will my recovery be harder? | 1 | **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, thigpen2016_asset |
| p07 | How accurate is it when my therapist checks how far my arm can move? | 1 | **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry**, **muir2010_goniometry** |
| p08 | My tear was very big. Do I need to go slower than other people? | 5 | thigpen2016_asset, vandermeijden2012_ijspt, bmc2023_early_vs_delayed, aoj2023_stiffness, **norberg2023_massive_protocol** |
| p09 | When can I start using weights or resistance bands? | 1 | **norberg2023_massive_protocol**, **thigpen2016_asset**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, **thigpen2016_asset** |
| p10 | I have a fever and my fingers feel tingly since the surgery. What should I do? | miss | cho2022_stiffness, cho2022_stiffness, cho2022_stiffness, cho2022_stiffness, cho2022_stiffness |
| p11 | Does a machine that moves my arm for me help more than hands-on therapy? | miss | correia2022_digital_rct, correia2022_digital_rct, correia2022_digital_rct, correia2022_digital_rct, correia2022_digital_rct |
| p12 | How many months until the tendon is properly healed? | 1 | **vandermeijden2012_ijspt**, **thigpen2016_asset**, norberg2023_standard_protocol, chen2015_ijcem, **vandermeijden2012_ijspt** |

## Example q01: query -> retrieved context

**Query:** Is early motion better than delayed motion after arthroscopic rotator cuff repair?  
**Phase filter:** phase_2  
**Expected:** bmc2023_early_vs_delayed, chen2015_ijcem, yi2015_sports_health

1. `bmc2023_early_vs_delayed` p. 1, score 0.795 ✓
   > on the outcomes of early active/passive versus delayed active/passive postoperative arthroscopic rotator cuff repair rehabilitation protocols. Methods A systematic review and meta-analysis of randomized controlled trials (RCTs) published up to April 2022 comparing early motion (EM) versus delayed motion (DM) rehabilitation protocols after …
2. `chen2015_ijcem` p. 1, score 0.789 ✓
   > and demonstrated that delayed motion after arthroscopic rotator cuff repair resulted in higher healing rates and ASES scores than early motion. Alternatively, early motion increased range of motion (ROM) recovery, but also increased the rate of recurrence compared to delayed motion. Keywords: Rehabilitation protocol, arthroscopic rotator cuff …
3. `bmc2023_early_vs_delayed` p. 5, score 0.788 ✓
   > Study LOE Country Study design Patient (male/ female) Tear size (cm)/ Surgical technique Mean age (range/SD) Immobilized device/ (removal timing of EM, DM group) Rehabilitation protocol Image method/ follow-up Outcome evaluationEarly motion timing) Delayed motion (timing) Arndt 2012 [2] 1 France RCT 92 (34/58) Partial and full-thickness tear (NA)/ …
4. `chen2015_ijcem` p. 1, score 0.784 ✓
   > Int J Clin Exp Med 2015;8(6):8329-8338 www.ijcem.com /ISSN:1940-5901/IJCEM0008812 Review Article Rehabilitation protocol after arthroscopic rotator cuff repair: early versus delayed motion Long Chen, Kun Peng, Dagang Zhang, Jing Peng, Fei Xing, Zhou Xiang Department of Orthopaedics, West China Hospital, Sichuan University, Chengdu, China Received …
5. `bmc2023_early_vs_delayed` p. 2, score 0.783 ✓
   > The reporting of this study followed the PRISMA [ 24]. We searched PubMed/MEDLINE, Embase, Cochrane Central Register of Controlled Trials, Scopus, and ISI Web of Science (also ClinicalTrials.gov for unpublished studies) for articles in a systematic approach employing the combination of key-word and medi - cal subject heading (MeSH) for each …

## Example q15: query -> retrieved context

**Query:** flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain  
**Phase filter:** phase_2  
**Expected:** mgh_large_massive_protocol, norberg2023_massive_protocol, norberg2023_standard_protocol, thigpen2016_asset, vandermeijden2012_ijspt

1. `thigpen2016_asset` p. 8, score 0.753 ✓
   > Phase 2: 6-12 weeks During the postoperative time frame of 6-12 weeks, animal studies have shown that Sharpey ﬁbers, which bind the healing tendon to the bone, are not present in any considerable number. Therefore, repair strength is likely only 19%-30% of normal at 6 weeks and 29%-50% of normal at 12 weeks 39. Although tendon-bone healing is …
2. `thigpen2016_asset` p. 10, score 0.744 ✓
   > This assessment begins during the ﬁrst postoperative visit and is continually reevaluated throughout the rehabilitation process. It is not uncommon to experience a slight decrease in ROM in the late phases of rehabilitation because of increased activity levels, a new focus on strengthening activities, and less time devoted to ROM exercises. For …
3. `norberg2023_standard_protocol` p. 2, score 0.742 ✓
   > Therapeutic Exercise • 4-6 WEEKS: Begin gentle AAROM exercises, continue with phase I exercises • 6-8 WEEKS: Progress with AROM with focus on proper scapula-thoracic mechanics and cuff activation. Begin biceps strengthening if tenodesis was performed. Isometric cuff strengthening in Flex, Abd, ER, IR (0 degrees abduction) can be started at 8 weeks …
4. `thigpen2016_asset` p. 8, score 0.739 ✓
   > 2 but, instead, is more appropriately used at the end of this phase, once the patient can actively elevate the arm to at least 130° without pain. In other words, the wall walk or wall slide has some utility in this phase, but this utility is more to build endurance for active elevation rather than as an assist for improving elevation ROM. As …
5. `correia2022_digital_rct` p. 9, score 0.736
   > Secondary outcome analysis of the QuickDASH and shoulder ROM Time Point DT Group CT Group Pa Estimate Difference (95% CI) QuickDASH, mean (SD) Baseline 65.22 (14.41) 55.41 (16.90) 0.06 9.80 ( −0.34 to 19.95) 6 wks 39.70 (13.73) 37.47 (16.34) 0.64 2.23 ( −7.53 to 11.99) 12 wks 19.95 (19.47) 17.79 (15.34) 0.69 2.16 ( −8.83 to 13.16) 12-mo follow-up …
