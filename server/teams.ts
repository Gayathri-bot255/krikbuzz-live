/** The league: 8 invented teams with 13 players each. A match has 26 players, 22 of them in the two playing XIs. */
import type { PlayerRole, Team } from '../shared/types.ts';

export interface Player { no: number; name: string; role: PlayerRole; bat: number; bowl: number }
export interface Squad extends Omit<Team, 'captain'> { ground: string; captain: number; players: Player[] }

/** Squad numbers 1 to 11 are the usual batting order; 12 and 13 are the reserves. Number 2 keeps wicket. */
const BAT = [1.18, 1.08, 1.22, 1.08, 1, 0.95, 0.85, 0.7, 0.5, 0.42, 0.33, 1, 0.4];
const role = (no: number): PlayerRole => (no === 2 ? 'Wicketkeeper' : no <= 5 || no === 12 ? 'Batter' : no <= 7 ? 'All-rounder' : 'Bowler');

function team(short: string, name: string, ground: string, captain: number, names: string): Squad {
  const players = names.split(',').map((n, i) => ({ no: i + 1, name: n.trim(), role: role(i + 1), bat: BAT[i], bowl: i >= 5 && i !== 11 ? 1 : 0 }));
  return { short, name, ground, captain, players };
}

const LIST = [
  team('MUM', 'Mumbai Mavericks', 'Wankhede Stadium, Mumbai', 4, 'Aarav Sharma, Ishaan Patel, Vikram Joshi, Rohan Desai, Neel Kulkarni, Aditya Rao, Harsh Jain, Kabir Singh, Nikhil Shah, Yash Dubey, Arnav Pillai, Omkar Naik, Parth Shinde'),
  team('DEL', 'Delhi Dynamos', 'Ridge Ground, Delhi', 2, 'Krish Gupta, Arjun Mehra, Manav Sethi, Dev Malhotra, Aryan Kapoor, Dhruv Verma, Karan Rana, Ravi Yadav, Vivek Bhat, Aman Ali, Varun Kumar, Tanmay Bose, Samar Gill'),
  team('BLM', 'Bengaluru Monsoon', 'Kaveri Ground, Bengaluru', 3, 'Akash Velankar, Ishaan Barua, Kunal Sehrawat, Roshan Thekkedath, Manav Dhingra, Tejas Gowdru, Yash Paranjpe, Nikhil Ambalam, Farhan Qazi, Samar Bhullar, Dev Kothandam, Varun Hegdekar, Anirudh Shastrin'),
  team('CHM', 'Chennai Marina', 'Marina Oval, Chennai', 4, 'Ashwath Perumalla, Naveen Thiruvalla, Gokul Rangachari, Prakash Elumalai, Vignesh Sundarapandi, Dinesh Kathirvel, Hari Muthukad, Sanjay Aranganath, Bala Cheran, Mohan Nagalingam, Jerome Rosario, Kishore Tamizhan, Ravi Vaikundam'),
  team('KLF', 'Kolkata Ferries', 'Hooghly Park, Kolkata', 2, 'Sourish Lahiri, Abir Mukhoti, Rudranil Ghatak, Tanmoy Pakrashi, Debjit Kanjilal, Arnab Sarkhel, Soumik Bhaduri, Partha Hazarika, Iqbal Laskar, Joydeep Maity, Subho Naskar, Pritam Adhikary, Nilesh Guhathakurta'),
  team('HYP', 'Hyderabad Pearls', 'Golconda Oval, Hyderabad', 7, 'Teja Kondapalli, Rayyan Quraishi, Srinath Vemulapati, Abhinav Gaddam, Charan Bojja, Zubair Hashmi, Lokesh Pothula, Faizal Baig, Manoj Yerram, Saketh Nalla, Irfan Moinuddin, Vamsi Duddela, Rakesh Chintala'),
  team('JPD', 'Jaipur Dunes', 'Amber Ground, Jaipur', 5, 'Digvijay Shekhot, Raghav Kachhwaha, Bhavesh Meenawat, Himmat Bhati, Lokendra Ranawat, Chirag Purohit, Devendra Gurjar, Yogesh Saini, Hemant Choudhary, Jaideep Khangarot, Mukesh Sirohi, Tushar Panwar, Kamal Jangid'),
  team('LKK', 'Lucknow Kites', 'Gomti Park, Lucknow', 3, 'Saif Kidwai, Utkarsh Srivas, Ayush Tripathee, Shivam Pandeya, Danish Rizvi, Prateek Awasthi, Alok Mishrani, Vivek Nigam, Zeeshan Abbasi, Rajat Katiyar, Ashish Dwivedi, Tanishq Bajpai, Samarth Shuklan'),
];
export const TEAMS: Record<string, Squad> = Object.fromEntries(LIST.map((t) => [t.short, t]));
export const ALL_PLAYERS = LIST.flatMap((t) => t.players.map((p) => p.name));

/** The always-live demo match. These two teams play nowhere else, so no team is ever in two matches at once. */
export const DEMO_TEAMS = ['MUM', 'DEL'] as const;

/** The other six teams, everyone against everyone, ordered so that neighbouring fixtures never share a team. */
export const FIXTURES: readonly (readonly [string, string])[] = [
  ['HYP', 'JPD'], ['CHM', 'BLM'], ['KLF', 'LKK'], ['BLM', 'JPD'], ['CHM', 'KLF'], ['LKK', 'HYP'], ['KLF', 'JPD'], ['CHM', 'LKK'],
  ['BLM', 'HYP'], ['JPD', 'CHM'], ['LKK', 'BLM'], ['KLF', 'HYP'], ['LKK', 'JPD'], ['HYP', 'CHM'], ['KLF', 'BLM'],
];

/** The eleven who play: squad numbers 1 to 11, in batting order. */
export const eleven = (s: Squad): Squad => ({ ...s, players: s.players.slice(0, 11) });
