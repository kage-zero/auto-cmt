// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DEFAULT_MAX_CONFERENCES_TR,
  parseMaxConferencesTr,
} from '../shared/config';
import {
  collectIndiaConferences,
  extractConferenceRows,
  findAllConferencesTab,
  findFilterInput,
  setKnockoutFilterValue,
} from '../content/conference-list';
import {
  findCreateSubmissionLink,
  resolveCreateSubmissionUrl,
} from '../content/conference-page';

const SAMPLE_ALL_CONFERENCES_HTML = `
  <div class="nav nav-pills" role="tablist">
    <button type="button" role="tab" aria-controls="conferenceListFormTable" class="nav-link active"
      data-bind="text: myConferencesTitle, click: myConferencesClick, css: {active: myConferences}, attr: {'aria-selected': myConferences}" aria-selected="true">My Conferences (50)</button>
    <button type="button" role="tab" aria-controls="conferenceListFormTable" class="nav-link"
      data-bind="text: allConferencesTitle, click: allConferencesClick, css: {active: allConferences}, attr: {'aria-selected': allConferences}">All Conferences</button>
  </div>
  <input type="text" class="p-1 px-2 rounded-3 form-control search-query" placeholder="type to filter…"
    data-bind="value: filterString, valueUpdate: 'afterkeydown'">
  <table id="conferenceListFormTable">
    <tbody>
      <tr>
        <td><a data-bind="text: (name || url()), attr: { href: url() }" href="https://cmt3.research.microsoft.com/ICCILS2028">International Conference on Computational Intelligence and Learning Systems (ICCILS 2028)</a></td>
        <td>4/15/2028</td>
        <td><span>Pune</span>, <span>India</span></td>
        <td><a target="_blank" href="https://www.iccils.in/">https://www.iccils.in/</a></td>
      </tr>
      <tr>
        <td><a href="https://cmt3.research.microsoft.com/AIINDIA2027">AI India 2027</a></td>
        <td>6/1/2027</td>
        <td><span>Mumbai</span>, <span>India</span></td>
        <td></td>
      </tr>
      <tr>
        <td><a href="https://cmt3.research.microsoft.com/AIINDIA2027">AI India 2027 (dup)</a></td>
        <td>6/1/2027</td>
        <td><span>Mumbai</span>, <span>India</span></td>
        <td></td>
      </tr>
      <tr>
        <td><a href="https://cmt3.research.microsoft.com/CONF3">Conf Three</a></td>
        <td>7/1/2027</td>
        <td><span>Delhi</span>, <span>India</span></td>
        <td></td>
      </tr>
      <tr>
        <td><a href="https://external.example.com/nope">External Site</a></td>
        <td>7/2/2027</td>
        <td><span>Bengaluru</span>, <span>India</span></td>
        <td></td>
      </tr>
      <tr>
        <td><a href="/RELATIVE2027">Relative Conf 2027</a></td>
        <td>8/1/2027</td>
        <td><span>Chennai</span>, <span>India</span></td>
        <td></td>
      </tr>
    </tbody>
  </table>
`;

const SAMPLE_CONFERENCE_LANDING_HTML = `
  <a class="btn btn-default btn-sm flex-shrink-0 text-nowrap align-self-start"
     data-bind="attr: { href: tracks[0].createUrl() }"
     role="button"
     href="/ICCILS2028/Track/1/Submission/Create">
    <i class="fas fa-plus" aria-hidden="true"></i>&nbsp;Create new submission
  </a>
`;

describe('parseMaxConferencesTr', () => {
  it('defaults to 5 when unset or invalid', () => {
    expect(DEFAULT_MAX_CONFERENCES_TR).toBe(5);
    expect(parseMaxConferencesTr(undefined)).toBe(5);
    expect(parseMaxConferencesTr('')).toBe(5);
    expect(parseMaxConferencesTr('0')).toBe(5);
    expect(parseMaxConferencesTr('-3')).toBe(5);
    expect(parseMaxConferencesTr('abc')).toBe(5);
  });

  it('parses positive integers from strings and numbers', () => {
    expect(parseMaxConferencesTr('5')).toBe(5);
    expect(parseMaxConferencesTr(' 12 ')).toBe(12);
    expect(parseMaxConferencesTr(3)).toBe(3);
    expect(parseMaxConferencesTr(4.9)).toBe(4);
  });
});

describe('conference-list helpers', () => {
  beforeEach(() => {
    document.body.innerHTML = SAMPLE_ALL_CONFERENCES_HTML;
  });

  it('finds the All Conferences tab button (not My Conferences) and filter input', () => {
    const tab = findAllConferencesTab(document);
    const input = findFilterInput(document);
    expect(tab).not.toBeNull();
    expect(tab?.textContent?.trim()).toBe('All Conferences');
    expect(tab?.getAttribute('data-bind')).toContain('allConferencesClick');
    expect(input).not.toBeNull();
    expect(input?.getAttribute('data-bind')).toContain('filterString');
  });

  it('sets Knockout filter text without clicking or pressing Enter', () => {
    const input = findFilterInput(document)!;
    const events: string[] = [];
    const keys: string[] = [];

    input.addEventListener('click', () => events.push('click'));
    input.addEventListener('input', () => events.push('input'));
    input.addEventListener('change', () => events.push('change'));
    input.addEventListener('keydown', (e) => keys.push(e.key));
    input.addEventListener('keyup', (e) => {
      events.push('keyup');
      keys.push(e.key);
    });

    setKnockoutFilterValue(input, 'india');

    expect(input.value).toBe('india');
    expect(events).toEqual(['input', 'keyup', 'change']);
    expect(keys).not.toContain('Enter');
  });

  it('extracts unique CMT conference URLs from first <td> and respects maxRows', () => {
    const two = extractConferenceRows(document, 2);
    expect(two).toEqual([
      {
        name: 'International Conference on Computational Intelligence and Learning Systems (ICCILS 2028)',
        url: 'https://cmt3.research.microsoft.com/ICCILS2028',
      },
      {
        name: 'AI India 2027',
        url: 'https://cmt3.research.microsoft.com/AIINDIA2027',
      },
    ]);

    const all = extractConferenceRows(document, 10);
    expect(all.map(c => c.url)).toEqual([
      'https://cmt3.research.microsoft.com/ICCILS2028',
      'https://cmt3.research.microsoft.com/AIINDIA2027',
      'https://cmt3.research.microsoft.com/CONF3',
      'https://cmt3.research.microsoft.com/RELATIVE2027',
    ]);
  });

  it('runs collectIndiaConferences sequence end-to-end', async () => {
    const tab = findAllConferencesTab(document)!;
    const clickSpy = vi.spyOn(tab, 'click');

    const rows = await collectIndiaConferences({
      doc: document,
      maxRows: 3,
      filterText: 'india',
      delayMs: 0,
      waitTimeoutMs: 100,
    });

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(findFilterInput(document)?.value).toBe('india');
    expect(rows).toHaveLength(3);
    expect(rows[0].url).toBe('https://cmt3.research.microsoft.com/ICCILS2028');
  });
});

describe('conference-page helpers', () => {
  beforeEach(() => {
    document.body.innerHTML = SAMPLE_CONFERENCE_LANDING_HTML;
  });

  it('finds the Create new submission link and resolves its absolute CMT URL', () => {
    const link = findCreateSubmissionLink(document);
    expect(link).not.toBeNull();
    expect(resolveCreateSubmissionUrl(link!)).toBe(
      'https://cmt3.research.microsoft.com/ICCILS2028/Track/1/Submission/Create'
    );
  });

  it('returns null when no Create new submission link exists', () => {
    document.body.innerHTML = '<div>Submissions are closed.</div>';
    expect(findCreateSubmissionLink(document)).toBeNull();
  });
});
